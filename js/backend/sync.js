// 自動同步：把書庫和閱讀位置放在使用者自己的 GitHub 私人倉庫，每台裝置都和它比對。
//
// 專案裡的「書庫/」和裝置裡的完全相同，另外有 閱讀位置.json 和「圖片/」。AI 金鑰、待存入的譯文和閱讀設定不同步。
// 每次同步都記下當時的內容（base），下次就知道是哪一邊改過：只有一邊改過就照那一邊，兩邊都改過就合併。
import { PICTURE_NAME, PICTURES } from "../pictures.js";
import { NetworkError, UserError } from "./errors.js";
import * as github from "./github.js";
import * as library from "./library.js";
import { mergeBook } from "./merge.js";
import * as pictures from "./pictures.js";
import * as store from "./store.js";

const CONNECTION = "同步設定.json"; // 含有鑰匙，不可以放進備份
const BASE = "同步紀錄.json"; // {commit, files: {路徑: SHA-1}, pictures: GitHub 上有哪些圖片, place: 上次同步時這台裝置的位置, remotePlace: 別台裝置的位置, time}
const PLACE = "閱讀位置.json";
const NAME = "novel-library";
const TRIES = 4;
const PICTURE_BATCH = 10; // 一次提交幾張圖片。圖片很多時分批，中途斷線也不用全部重來
const BOOK_FILE = new RegExp(`^${library.ROOT}/[^/]+_([nx]\\d\\w*)/.+\\.md$`);

let checked = null; // 最後一次確認兩邊相同的時間

export const isShared = (path) => path.startsWith(`${library.ROOT}/`);

// token 給「連接另一台裝置」用，不會傳到 GitHub 以外的地方
export function status() {
  const connection = store.readJson(CONNECTION);
  return connection ? { repo: connection.repo, token: connection.token, time: checked ?? store.readJson(BASE)?.time ?? null } : null;
}

export async function connect(token) {
  let connection;
  try {
    connection = await github.connect(token.trim(), NAME);
  } catch (error) {
    throw explain(error);
  }
  const isSame = store.readJson(CONNECTION)?.id === connection.id;
  await store.change(() => {
    store.writeJson(CONNECTION, connection);
    if (!isSame) store.remove(BASE);
  });
}

export const disconnect = () => store.change(() => {
  store.remove(CONNECTION);
  store.remove(BASE);
});

function explain(error) {
  if (!(error instanceof NetworkError)) return error;
  return Object.assign(new UserError(error.status ? `GitHub 發生錯誤（${error.status}），晚一點會自動再同步。` : "連不上 GitHub，有網路時會自動再同步。"), { isOffline: !error.status });
}

const ids = new Map(); // 路徑 → {text, id}，內容沒變就不用重新計算
async function readLocal() {
  const texts = new Map(store.listFolders().filter((folder) => isShared(`${folder}/`))
    .flatMap((folder) => store.list(folder).map((name) => [`${folder}/${name}`, store.read(`${folder}/${name}`)]))
    .filter(([path]) => BOOK_FILE.test(path)));
  const files = new Map(await Promise.all([...texts].map(async ([path, text]) => {
    if (ids.get(path)?.text !== text) ids.set(path, { text, id: await github.blobId(text) });
    return [path, ids.get(path).id];
  })));
  return { texts, files };
}

const isEqual = (a, b) => a.size === b.size && [...a].every(([path, id]) => b.get(path) === id);
const onlyBooks = (files) => new Map([...files].filter(([path]) => BOOK_FILE.test(path)));

// 作品編號 → 這部小說的檔案
function groupBooks(files) {
  const books = new Map();
  for (const [path, value] of files) {
    const [, ncode] = path.match(BOOK_FILE);
    if (!books.has(ncode)) books.set(ncode, new Map());
    books.get(ncode).set(path, value);
  }
  return books;
}

// 每部小說要怎麼處理：take 照遠端的，merge 兩邊合併。不用改的不列出
function planBooks(local, remote, base) {
  const [mine, theirs, old] = [local, remote, base].map(groupBooks);
  const none = new Map();
  return [...theirs.keys(), ...[...mine.keys()].filter((ncode) => !theirs.has(ncode))].flatMap((ncode) => {
    const [m, t, b] = [mine, theirs, old].map((books) => books.get(ncode) ?? none);
    if (isEqual(m, t) || isEqual(t, b)) return [];
    if (isEqual(m, b) || !m.size) return [{ ncode, action: "take", mine: m, theirs: t, base: b }];
    return t.size ? [{ ncode, action: "merge", mine: m, theirs: t, base: b }] : []; // 別台刪除、這台又改過的，留著
  });
}

// 去掉書名資料夾，因為兩邊的書名可能不同
const fromFolder = (files, texts) => new Map([...files].flatMap(([path, id]) => (texts.has(id) ? [[path.split("/").slice(2).join("/"), texts.get(id)]] : [])));

// 把遠端的修改放進書庫，回傳改了哪些小說
async function applyRemote(connection, local, remote, base) {
  const plans = planBooks(local.files, remote, base);
  if (!plans.length) return [];
  const texts = new Map([...local.files].map(([path, id]) => [id, local.texts.get(path)]));
  const wanted = plans.flatMap(({ action, theirs, base: old }) => [...theirs.values(), ...(action === "merge" ? old.values() : [])]);
  for (const [id, text] of await github.readBlobs(connection, [...new Set(wanted)].filter((id) => !texts.has(id)))) texts.set(id, text);
  await store.change(() => {
    for (const { ncode, action, mine, theirs, base: old } of plans) {
      // 下載時使用者可能又改了書庫
      for (const path of mine.keys()) if (store.read(path) !== local.texts.get(path)) throw new Changed();
      if (action === "merge") {
        mergeBook(ncode, fromFolder(old, texts), fromFolder(theirs, texts));
        continue;
      }
      for (const path of mine.keys()) if (!theirs.has(path)) store.remove(path);
      for (const [path, id] of theirs) store.write(path, texts.get(id));
    }
  });
  return plans.map(({ ncode }) => ncode);
}

class Changed extends Error {}

// 閱讀位置：這台裝置讀過就用這台的，否則用別台的
const placeKey = (place) => (place?.key ? `${place.key}:${place.index ?? 0}` : "");
const isKnown = (place) => /^[nx]\d\w*\/\d+$/.test(place?.key);

function choosePlace(mine, theirs, isMineChanged, isTheirsChanged) {
  if (!placeKey(mine)) return theirs;
  if (!isKnown(theirs) || placeKey(mine) === placeKey(theirs)) return mine;
  if (isMineChanged && isTheirsChanged) return (theirs.time ?? 0) > (mine.time ?? 0) ? theirs : mine;
  return isTheirsChanged ? theirs : mine;
}

// updated 是被更新的小說，中途出錯時頁面也要顯示已經更新的部分
async function syncOnce(connection, place, isSettled, updated) {
  const saved = store.readJson(BASE);
  let base = new Map(Object.entries(saved?.files ?? {}));
  const head = await github.readHead(connection);
  let local = await readLocal();
  const isPlaceChanged = ![saved?.place ?? "", saved?.remotePlace].includes(placeKey(place));
  if (saved?.commit === head && isEqual(local.files, onlyBooks(base)) && !(isPlaceChanged && isSettled)) {
    checked = Date.now();
    return { place: null };
  }

  const tree = saved?.commit === head ? base : await github.readTree(connection, head);
  // 專案被刪掉重建時，舊的紀錄不能用，否則會以為全部的小說都被刪除了
  if (saved && saved.commit !== head && !await github.hasCommit(connection, saved.commit)) base = new Map();
  const remote = onlyBooks(tree);
  const books = await applyRemote(connection, local, remote, onlyBooks(base));

  for (const book of books) updated.add(book);

  const placeId = tree.get(PLACE);
  const isTheirsChanged = Boolean(placeId) && placeId !== base.get(PLACE);
  let theirs = null;
  if (isTheirsChanged) {
    try {
      theirs = JSON.parse((await github.readBlobs(connection, [placeId])).get(placeId));
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  const chosen = choosePlace(place, theirs, isPlaceChanged, isTheirsChanged);
  const isTaken = isTheirsChanged && chosen === theirs && placeKey(theirs) !== placeKey(place);

  if (books.length) local = await readLocal();
  const changes = [...local.files].filter(([path, id]) => remote.get(path) !== id).map(([path]) => [path, local.texts.get(path)]);
  for (const path of remote.keys()) if (!local.files.has(path)) changes.push([path, null]);
  const count = changes.length;
  const files = new Map([...local.files, ...(placeId ? [[PLACE, placeId]] : [])]);
  let isPlaceSaved = !isPlaceChanged || isTaken;
  if (!isTaken && isPlaceChanged && (isSettled || count)) {
    isPlaceSaved = true;
    const text = JSON.stringify(place, null, 2);
    const id = await github.blobId(text);
    if (id !== placeId && (!theirs || placeKey(theirs) !== placeKey(place))) {
      changes.push([PLACE, text]);
      files.set(PLACE, id);
    }
  }
  const commit = changes.length ? await github.commit(connection, head, changes, count ? `更新 ${count} 個檔案` : "記住讀到哪裡") : head;
  if (!commit) return null;
  checked = Date.now();
  await store.change(() => store.writeJson(BASE, {
    commit,
    files: Object.fromEntries(files),
    pictures: tree === base ? saved?.pictures : picturesIn(tree),
    place: isPlaceSaved ? placeKey(place) : saved?.place ?? "",
    remotePlace: theirs ? placeKey(theirs) : saved?.remotePlace,
    time: checked,
  }));
  return { place: isTaken ? theirs : null };
}

const picturesIn = (tree) => [...tree.keys()].filter((path) => path.startsWith(`${PICTURES}/`)).map((path) => path.slice(PICTURES.length + 1)).filter((name) => PICTURE_NAME.test(name));

// 同步書庫用到的圖片。要在 syncOnce() 之後執行，這時兩邊的文字相同。回傳下載了幾張
async function syncPictures(connection) {
  const saved = store.readJson(BASE);
  let { commit } = saved;
  const remote = new Set(saved.pictures ?? picturesIn(await github.readTree(connection, commit)));
  const used = pictures.listUsed();
  const remember = () => store.change(() => {
    // 中途停止同步時不要再寫入
    if (store.has(BASE)) store.writeJson(BASE, { ...store.readJson(BASE), commit, pictures: [...remote] });
  });
  if (!saved.pictures) await remember();

  let count = 0;
  for (const name of used) {
    if (store.hasPicture(name) || !remote.has(name)) continue;
    await pictures.save([[name, await github.readBytes(connection, name.split(".")[0])]]);
    count += 1;
  }
  const added = [...used].filter((name) => store.hasPicture(name) && !remote.has(name));
  let removed = [...remote].filter((name) => !used.has(name));
  while (added.length || removed.length) {
    const names = added.splice(0, PICTURE_BATCH);
    const files = [];
    for (const name of names) files.push([`${PICTURES}/${name}`, await store.readPicture(name)]);
    const next = await github.commitBytes(connection, commit, files, removed.map((name) => `${PICTURES}/${name}`), "更新圖片");
    if (!next) break; // 別台裝置剛好也在提交，下次再繼續
    commit = next;
    for (const name of names) remote.add(name);
    for (const name of removed) remote.delete(name);
    removed = [];
    await remember();
  }
  return count;
}

// 同步一次。place 是這台裝置讀到的位置；isSettled 是使用者已經停下來，可以記到 GitHub。
// 回傳 {books: 被更新的小說（出錯時放在錯誤裡）, place: 別台裝置較新的閱讀位置，沒有時是 null, pictures: 下載了幾張圖片}
export async function run(place, isSettled) {
  const connection = store.readJson(CONNECTION);
  if (!connection) return { books: [], place: null };
  const books = new Set();
  let newPlace = null;
  try {
    for (let count = 0; count < TRIES; count += 1) {
      try {
        const result = await syncOnce(connection, place, isSettled, books);
        if (!result) continue;
        newPlace = result.place;
        return { books: [...books], place: newPlace, pictures: await syncPictures(connection) };
      } catch (error) {
        if (!(error instanceof Changed)) throw error;
      }
    }
  } catch (error) {
    throw Object.assign(explain(error), { books: [...books], place: newPlace });
  }
  throw new UserError("書庫一直有新的修改，晚一點會自動再同步。");
}
