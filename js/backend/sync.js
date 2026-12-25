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
import * as share from "./share.js";
import * as store from "./store.js";

const CONNECTION = "同步設定.json"; // 含有鑰匙，不可以放進備份
const BASE = "同步紀錄.json"; // {commit, files: {路徑: SHA-1}, pictures: GitHub 上有哪些圖片, held: 還沒有下載的小說, heldBytes: 它們的大小, place: 上次同步時這台裝置的位置, remotePlace: 別台裝置的位置, time}
const PLACE = "閱讀位置.json";
const NAME = "novel-library";
const TRIES = 4;
const MEGABYTE = 1_000_000;
const PICTURE_BATCH = 40; // 一次提交幾張圖片。圖片很多時分批，中途斷線也不用全部重來
const PICTURE_BYTES = 4 * MEGABYTE; // 一次提交的圖片大小
const TEXT_BATCH = 2 * MEGABYTE; // 一次下載或提交多少文字。分批完成，其他裝置可以先看到一部分
const PARALLEL = 4; // 同時下載幾張圖片
const LARGE = 10 * MEGABYTE; // 要下載的超過這個大小時，先問使用者
const SMALL = 2 * MEGABYTE; // 需要先問時，這個大小以內的修改仍然直接下載
const BOOK_FILE = new RegExp(`^${library.ROOT}/[^/]+_([nx]\\d\\w*)/.+\\.md$`);

// 正在上傳或下載時的進度：{isUpload, done, total}
export let progress = null;
function report(value) {
  progress = value;
  globalThis.dispatchEvent?.(new Event("sync-progress"));
}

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

// 用 QR 碼分享
const withConnection = (action) => async (...values) => {
  const connection = store.readJson(CONNECTION);
  if (!connection) throw new UserError("用 QR 碼分享要先綁定 GitHub 帳號，檔案才有地方暫放。");
  try {
    return await action(connection, ...values);
  } catch (error) {
    if (error instanceof NetworkError && !error.status) throw new UserError("上傳失敗，請確認網路後再試一次。");
    throw explain(error);
  }
};
export const uploadShare = withConnection(share.upload);
export const linkShare = withConnection(share.link);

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

const ncodeOf = (path) => path.match(BOOK_FILE)[1];

// 要下載的內容太大時，先下載小的，回傳其他要等使用者決定的小說 {held: Set(作品編號), heldBytes}
function holdLarge(plans, known, pictureBytes) {
  const items = plans.map(({ ncode, theirs }) => ({ ncode, bytes: [...new Set(theirs.values())].reduce((sum, id) => sum + (known.has(id) ? 0 : github.sizeOf(id) ?? 0), 0) }));
  const total = items.reduce((sum, { bytes }) => sum + bytes, 0);
  const held = new Set();
  let heldBytes = 0;
  if (total + pictureBytes <= LARGE) return { held, heldBytes };
  let budget = SMALL;
  for (const { ncode, bytes } of items.sort((a, b) => a.bytes - b.bytes)) {
    budget -= bytes;
    if (budget >= 0) continue;
    held.add(ncode);
    heldBytes += bytes;
  }
  return { held, heldBytes };
}

// 把遠端的修改放進書庫，回傳改了哪些小說。分批存入，中途斷線時已經下載的不用重來
async function applyRemote(connection, local, plans, updated) {
  if (!plans.length) return;
  const texts = new Map([...local.files].map(([path, id]) => [id, local.texts.get(path)]));
  const wanted = ({ action, theirs, base: old }) => [...new Set([...theirs.values(), ...(action === "merge" ? old.values() : [])])].filter((id) => !texts.has(id));
  const total = new Set(plans.flatMap(wanted)).size;
  let done = 0;
  while (plans.length) {
    const batch = [];
    const ids = new Set();
    for (let bytes = 0; plans.length && (!batch.length || bytes < TEXT_BATCH);) {
      const plan = plans.shift();
      batch.push(plan);
      for (const id of wanted(plan)) {
        ids.add(id);
        bytes += github.sizeOf(id) ?? 0;
      }
    }
    const found = await github.readBlobs(connection, [...ids], (count) => report({ isUpload: false, done: done + count, total }));
    for (const [id, text] of found) texts.set(id, text);
    done += ids.size;
    await store.change(() => {
      for (const { ncode, action, mine, theirs, base: old } of batch) {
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
    for (const { ncode } of batch) updated.add(ncode);
  }
}

// 把修改分成幾次提交，同一部小說盡量放在一起
function splitChanges(changes) {
  const batches = [[]];
  let size = 0;
  for (const change of changes) {
    const length = 3 * (change[1]?.length ?? 0); // 中日文一個字是 3 個位元組
    if (size && size + length > TEXT_BATCH) {
      batches.push([]);
      size = 0;
    }
    batches.at(-1).push(change);
    size += length;
  }
  return batches;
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

// updated 是被更新的小說，中途出錯時頁面也要顯示已經更新的部分。canDownload 是可以下載很大的內容
async function syncOnce(connection, place, isSettled, updated, canDownload) {
  const saved = store.readJson(BASE);
  let base = new Map(Object.entries(saved?.files ?? {}));
  const head = await github.readHead(connection);
  let local = await readLocal();
  const isPlaceChanged = ![saved?.place ?? "", saved?.remotePlace].includes(placeKey(place));
  const wasHeld = saved?.held?.length > 0;
  if (saved?.commit === head && isEqual(local.files, onlyBooks(base)) && !(isPlaceChanged && isSettled) && !(wasHeld && canDownload)) {
    checked = Date.now();
    return { place: null };
  }

  const isSameTree = saved?.commit === head && !wasHeld;
  const tree = isSameTree ? base : await github.readTree(connection, head);
  // 專案被刪掉重建時，舊的紀錄不能用，否則會以為全部的小說都被刪除了
  if (saved && saved.commit !== head && !await github.hasCommit(connection, saved.commit)) base = new Map();
  const names = isSameTree ? saved.pictures : picturesIn(tree);
  const remote = onlyBooks(tree);
  const plans = planBooks(local.files, remote, onlyBooks(base));
  const { held, heldBytes } = canDownload ? { held: new Set(), heldBytes: 0 }
    : holdLarge(plans, new Set(local.files.values()), sumPictures((names ?? []).filter((name) => !store.hasPicture(name))));
  const isHeld = (path) => held.has(ncodeOf(path));
  await applyRemote(connection, local, plans.filter(({ ncode }) => !held.has(ncode)), updated);

  const placeId = tree.get(PLACE);
  let isTheirsChanged = Boolean(placeId) && placeId !== base.get(PLACE);
  let theirs = null;
  if (isTheirsChanged) {
    try {
      theirs = JSON.parse((await github.readBlobs(connection, [placeId])).get(placeId));
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  // 讀到的小說還沒有下載，等下載後再接著讀
  const isPlaceHeld = held.has(theirs?.key?.split("/")[0]);
  if (isPlaceHeld) {
    isTheirsChanged = false;
    theirs = null;
  }
  const chosen = choosePlace(place, theirs, isPlaceChanged, isTheirsChanged);
  const isTaken = isTheirsChanged && chosen === theirs && placeKey(theirs) !== placeKey(place);

  if (updated.size) local = await readLocal();
  const changes = [...local.files].filter(([path, id]) => remote.get(path) !== id && !isHeld(path)).map(([path]) => [path, local.texts.get(path)]);
  for (const path of remote.keys()) if (!local.files.has(path) && !isHeld(path)) changes.push([path, null]);
  const count = changes.length;
  // 提交到目前為止，GitHub 上的內容。還沒下載的小說維持上次的紀錄，下次才知道有更新
  const files = new Map([...tree].filter(([path]) => (BOOK_FILE.test(path) ? !isHeld(path) : path === PLACE)));
  for (const [path, id] of base) if (BOOK_FILE.test(path) && isHeld(path)) files.set(path, id);
  if (isPlaceHeld) {
    if (base.has(PLACE)) files.set(PLACE, base.get(PLACE));
    else files.delete(PLACE);
  }
  let isPlaceSaved = !isPlaceChanged || isTaken;
  let placeChange = null;
  if (!isTaken && !isPlaceHeld && isPlaceChanged && (isSettled || count)) {
    isPlaceSaved = true;
    const text = JSON.stringify(place, null, 2);
    const id = await github.blobId(text);
    if (id !== placeId && (!theirs || placeKey(theirs) !== placeKey(place))) placeChange = { text, id };
  }

  const remember = (commit, isDone) => store.change(() => {
    if (!store.has(CONNECTION)) return; // 中途停止同步
    store.writeJson(BASE, {
      commit,
      files: Object.fromEntries(files),
      pictures: names,
      ...(held.size && { held: [...held], heldBytes }),
      place: isDone && isPlaceSaved ? placeKey(place) : saved?.place ?? "",
      remotePlace: isDone && theirs ? placeKey(theirs) : saved?.remotePlace,
      time: checked,
    });
  });
  const batches = splitChanges(changes);
  let commit = head;
  let done = 0;
  for (const [i, batch] of batches.entries()) {
    const isLast = i === batches.length - 1;
    const all = isLast && placeChange ? [...batch, [PLACE, placeChange.text]] : batch;
    if (!all.length) break;
    commit = await github.commit(connection, commit, all, count ? `更新 ${batch.length} 個檔案` : "記住讀到哪裡");
    if (!commit) return null;
    for (const [path, text] of batch) {
      if (text === null) files.delete(path);
      else files.set(path, local.files.get(path));
    }
    if (isLast) break;
    done += batch.length;
    report({ isUpload: true, done, total: count });
    await remember(commit, false);
  }
  if (placeChange) files.set(PLACE, placeChange.id);
  checked = Date.now();
  await remember(commit, true);
  return { place: isTaken ? theirs : null };
}

const picturesIn = (tree) => [...tree.keys()].filter((path) => path.startsWith(`${PICTURES}/`)).map((path) => path.slice(PICTURES.length + 1)).filter((name) => PICTURE_NAME.test(name));

const idOf = (name) => name.split(".")[0];
const sumPictures = (names) => names.reduce((sum, name) => sum + (github.sizeOf(idOf(name)) ?? 0), 0);

// 同步書庫用到的圖片。要在 syncOnce() 之後執行，這時兩邊的文字相同。
// 回傳 {count: 下載了幾張, pending: 太大而還沒下載的大小}
async function syncPictures(connection, canDownload) {
  const saved = store.readJson(BASE);
  let { commit } = saved;
  let remote = new Set(saved.pictures);
  const isHeld = saved.held?.length > 0;
  const used = pictures.listUsed();
  // 有還沒下載的小說時，不知道哪些圖片是它們的，所以全部都算
  const findMissing = () => [...remote].filter((name) => !store.hasPicture(name) && (isHeld || used.has(name)));
  let missing = findMissing();
  if (!saved.pictures || (!canDownload && missing.some((name) => github.sizeOf(idOf(name)) === undefined))) {
    remote = new Set(picturesIn(await github.readTree(connection, commit)));
    missing = findMissing();
  }
  const remember = () => store.change(() => {
    // 中途停止同步時不要再寫入
    if (store.has(BASE)) store.writeJson(BASE, { ...store.readJson(BASE), commit, pictures: [...remote] });
  });
  if (!saved.pictures) await remember();

  const bytes = sumPictures(missing);
  const isWaiting = !canDownload && (isHeld || bytes > LARGE);
  const total = missing.length;
  let count = 0;
  while (!isWaiting && missing.length) {
    const batch = missing.splice(0, PARALLEL);
    await pictures.save(await Promise.all(batch.map(async (name) => [name, await github.readBytes(connection, idOf(name))])));
    count += batch.length;
    report({ isUpload: false, done: count, total, isPictures: true });
  }

  const added = [...used].filter((name) => store.hasPicture(name) && !remote.has(name));
  let removed = isHeld ? [] : [...remote].filter((name) => !used.has(name));
  const uploads = added.length;
  while (added.length || removed.length) {
    const files = [];
    const names = [];
    for (let size = 0; added.length && names.length < PICTURE_BATCH && size < PICTURE_BYTES;) {
      const name = added.shift();
      const content = await store.readPicture(name);
      names.push(name);
      files.push([`${PICTURES}/${name}`, content]);
      size += content.length;
    }
    const next = await github.commitBytes(connection, commit, files, removed.map((name) => `${PICTURES}/${name}`), "更新圖片");
    if (!next) break; // 別台裝置剛好也在提交，下次再繼續
    commit = next;
    for (const name of names) remote.add(name);
    for (const name of removed) remote.delete(name);
    removed = [];
    await remember();
    if (uploads) report({ isUpload: true, done: uploads - added.length, total: uploads, isPictures: true });
  }
  return { count, pending: isWaiting ? bytes : 0 };
}

// 同步一次。place 是這台裝置讀到的位置；isSettled 是使用者已經停下來，可以記到 GitHub。
// canDownload 是 false 時，很大的內容先不下載。
// 回傳 {books: 被更新的小說（出錯時放在錯誤裡）, place: 別台裝置較新的閱讀位置，沒有時是 null, pictures: 下載了幾張圖片, pending: 還沒下載的大小（位元組）}
export async function run(place, isSettled, canDownload = true) {
  const connection = store.readJson(CONNECTION);
  if (!connection) return { books: [], place: null };
  const books = new Set();
  let newPlace = null;
  try {
    for (let count = 0; count < TRIES; count += 1) {
      try {
        const result = await syncOnce(connection, place, isSettled, books, canDownload);
        if (!result) continue;
        newPlace = result.place;
        const { count: found, pending } = await syncPictures(connection, canDownload);
        return { books: [...books], place: newPlace, pictures: found, pending: pending + (store.readJson(BASE)?.heldBytes ?? 0) };
      } catch (error) {
        if (!(error instanceof Changed)) throw error;
      }
    }
  } catch (error) {
    throw Object.assign(explain(error), { books: [...books], place: newPlace });
  } finally {
    report(null);
  }
  throw new UserError("書庫一直有新的修改，晚一點會自動再同步。");
}
