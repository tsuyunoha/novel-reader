// 儲存空間：把「路徑 → 文字」存在瀏覽器的 IndexedDB，內容和 Windows 版的資料夾完全相同。
// 文字全部先讀進記憶體，所以讀取是同步的；修改一律經過 change()，一次修改全部成功或全部不變。
import { UserError } from "./errors.js";

const folders = new Map(); // 資料夾路徑 → Map(檔名 → 文字)
let database;
let pictures = new Set(); // 有哪些圖片，內容用到時才讀取
let changed = null; // 這次修改動過的檔案：路徑 → 原本的文字
let queue = Promise.resolve();
let onChange = () => {};

const done = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

const split = (path) => {
  const at = path.lastIndexOf("/");
  return [path.slice(0, Math.max(at, 0)), path.slice(at + 1)];
};

function put(path, text) {
  const [folder, name] = split(path);
  if (text === undefined) {
    folders.get(folder)?.delete(name);
    if (!folders.get(folder)?.size) folders.delete(folder);
    return;
  }
  if (!folders.has(folder)) folders.set(folder, new Map());
  folders.get(folder).set(name, text);
}

export async function open() {
  const request = indexedDB.open("novel-reader", 2);
  request.onupgradeneeded = ({ oldVersion }) => {
    if (oldVersion < 1) {
      request.result.createObjectStore("files");
      request.result.createObjectStore("fonts");
    }
    request.result.createObjectStore("pictures");
  };
  database = await done(request);
  database.onversionchange = () => database.close();
  const files = database.transaction("files").objectStore("files");
  const [paths, texts] = await Promise.all([done(files.getAllKeys()), done(files.getAll())]);
  paths.forEach((path, i) => put(path, texts[i]));
  pictures = new Set(await done(database.transaction("pictures").objectStore("pictures").getAllKeys()));
}

// 讓出儲存空間給另一個分頁。之後這個分頁不能再存檔
export const close = () => database.close();

// 讀取

export function read(path) {
  const [folder, name] = split(path);
  return folders.get(folder)?.get(name);
}

export const has = (path) => read(path) !== undefined;

// 直接放在這個資料夾裡的檔名
export const list = (folder) => [...(folders.get(folder)?.keys() ?? [])];

export const listFolders = () => [...folders.keys()];

export const readJson = (path) => (has(path) ? JSON.parse(read(path)) : undefined);

// 每次存好後呼叫 callback(改過的路徑)
export const watch = (callback) => { onChange = callback; };

// 修改，只能在 change() 裡呼叫

export function write(path, text) {
  if (!changed) throw new Error(`沒有經過 change() 就修改 ${path}`);
  if (!changed.has(path)) changed.set(path, read(path));
  put(path, text);
}

export const remove = (path) => write(path, undefined);
export const writeJson = (path, data) => write(path, JSON.stringify(data, null, 2));

async function commit(paths) {
  const transaction = database.transaction("files", "readwrite", { durability: "strict" });
  const files = transaction.objectStore("files");
  for (const path of paths) {
    if (has(path)) files.put(read(path), path);
    else files.delete(path);
  }
  await new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onabort = () => reject(transaction.error);
  });
}

// 執行一次修改，回傳 action 的結果。action 不能有 await。出錯或存不進去時，全部恢復原狀
export function change(action) {
  const result = queue.then(async () => {
    changed = new Map();
    const before = changed;
    try {
      const value = action();
      changed = null;
      if (before.size) {
        await commit(before.keys());
        const paths = [...before.keys()];
        queueMicrotask(() => onChange(paths));
      }
      return value;
    } catch (error) {
      changed = null;
      for (const [path, text] of before) put(path, text);
      if (error?.name === "QuotaExceededError") throw new UserError("這台裝置的儲存空間不夠，所以沒有存入。請先清出空間再試一次。");
      if (error?.name === "InvalidStateError") throw new UserError("閱讀器已經在另一個分頁使用，請關閉這一頁。");
      throw error;
    }
  });
  queue = result.catch(() => {});
  return result;
}

// 字型檔很大，用到時才讀取

export const listFonts = () => done(database.transaction("fonts").objectStore("fonts").getAllKeys());
export const readFont = (name) => done(database.transaction("fonts").objectStore("fonts").get(name));

export async function saveFont(name, content) {
  try {
    await done(database.transaction("fonts", "readwrite").objectStore("fonts").put(content, name));
  } catch (error) {
    if (error?.name === "QuotaExceededError") throw new UserError("這台裝置的儲存空間不夠，所以沒有存入。請先清出空間再試一次。");
    throw error;
  }
}

// 圖片

export const listPictures = () => [...pictures];
export const hasPicture = (name) => pictures.has(name);
export const readPicture = (name) => done(database.transaction("pictures").objectStore("pictures").get(name));

// action 對 objectStore 做一些修改，全部成功或全部不變
async function changePictures(action) {
  const transaction = database.transaction("pictures", "readwrite");
  action(transaction.objectStore("pictures"));
  await new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onabort = () => reject(transaction.error);
  });
}

// files 是 [[檔名, 內容]]
export async function savePictures(files) {
  if (!files.length) return;
  try {
    await changePictures((store) => { for (const [name, bytes] of files) store.put(bytes, name); });
  } catch (error) {
    if (error?.name === "QuotaExceededError") throw new UserError("這台裝置的儲存空間不夠，所以沒有存入。請先清出空間再試一次。");
    throw error;
  }
  for (const [name] of files) pictures.add(name);
}

export async function removePictures(names) {
  if (!names.length) return;
  await changePictures((store) => { for (const name of names) store.delete(name); });
  for (const name of names) pictures.delete(name);
}
