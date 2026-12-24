// 備份、還原，以及從 Windows 版搬移書庫。
//
// 備份檔是 zip，裡面和 Windows 版的資料夾相同：書庫/、待存入/、字型/，另外有 閱讀設定.json。不含 API 金鑰。
// 還原時不會覆蓋任何譯文：同一話內容不同時，較新的當主要版本，另一份留成舊版本。
import { decodeText } from "../decode.js";
import { strFromU8, strToU8, unzipSync, zipSync } from "../vendor/fflate.js";
import * as drafts from "./drafts.js";
import { UserError } from "./errors.js";
import * as fonts from "./fonts.js";
import * as library from "./library.js";
import * as store from "./store.js";
import { timeName } from "./text.js";

const PREFERENCES = "閱讀設定.json";
const FONTS = "字型";
const RECORD = "備份紀錄.json";
const REMIND_DAYS = 7;
const DAY = 86_400_000;

const zip = (files) => new Blob([zipSync(Object.fromEntries(files), { level: 6 })], { type: "application/zip" });
const zipTexts = (files) => files.map(([path, text]) => [path, strToU8(text)]);

export function exportBook(ncode, type) {
  if (type === "md") {
    const { name, text } = library.exportText(ncode);
    return { name: `${name}.md`, content: new Blob([text], { type: "text/markdown" }) };
  }
  const { name, files } = library.exportFiles(ncode);
  return { name: `${name}.zip`, content: zip(zipTexts(files)) };
}

// preferences 是頁面的閱讀設定和讀到的位置
export async function create(preferences) {
  const books = library.listBooks().flatMap(({ id }) => library.exportFiles(id).files.map(([path, text]) => [`書庫/${path}`, text]));
  const files = zipTexts([...books, ...drafts.exportFiles(), [PREFERENCES, JSON.stringify(preferences, null, 2)]]);
  for (const name of await fonts.listFonts()) files.push([`${FONTS}/${name}`, [new Uint8Array(await fonts.readFont(name)), { level: 0 }]]);
  return { name: `小說匯出_${timeName().slice(0, 13)}.zip`, content: zip(files), mark: contents() };
}

// 提醒備份

// 用來判斷備份之後有沒有變動。改譯名時字數可能不變，但小說資訊裡的更新時間會變
const contents = () => library.listBooks().map(({ id }) => library.exportFiles(id).files.map(([path, text]) => `${path}:${path.endsWith(library.INFO) ? text : text.length}`).join("\n")).join("\n");

const digest = async (text) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", strToU8(text)))].map((byte) => byte.toString(16).padStart(2, "0")).join("");

export async function markSaved(mark) {
  const hash = await digest(mark);
  await store.change(() => store.writeJson(RECORD, { time: Date.now(), hash }));
}

// 回傳 {days, isDue}：上次備份是幾天前（沒有備份過是 null），以及該不該提醒
export async function status() {
  if (!library.listBooks().length) return { days: null, isDue: false };
  const { time, hash, since } = store.readJson(RECORD) ?? {};
  if (!time && !since) await store.change(() => store.writeJson(RECORD, { since: Date.now() })); // 還沒備份過時，從有書的那天開始算
  const start = time ?? since ?? Date.now();
  const isDue = Date.now() - start >= REMIND_DAYS * DAY && hash !== await digest(contents());
  return { days: time ? Math.floor((Date.now() - time) / DAY) : null, isDue };
}

// 還原

// Windows 重新壓縮的檔案可能用 Big5 記錄檔名，這時 fflate 會把每個位元組當成一個字
function fixName(name) {
  if (!/[\x80-\xff]/.test(name) || /[^\x00-\xff]/.test(name)) return name;
  const bytes = Uint8Array.from(name, (char) => char.charCodeAt(0));
  for (const encoding of ["utf-8", "big5", "gb18030"]) {
    try {
      return new TextDecoder(encoding, { fatal: true }).decode(bytes);
    } catch { /* 換下一種編碼 */ }
  }
  return name;
}

const isUsed = (path) => /\.(md|json|ttf|otf|woff2?)$/i.test(path);
// 可能是小說文字的檔案。檔名是亂碼時副檔名也可能不見，所以只排除確定不是文字的
const isText = (path) => !/\/$|(?:^|\/)(?:\.|__MACOSX|mimetype$)|\.(?:json|ttf|otf|woff2?|jpe?g|png|gif|webp|bmp|svg|pdf|epub|mobi|azw3?|docx?|x?html?|css|js|opf|ncx|xml|exe|rar|7z|mp3|mp4|url|lnk)$/i.test(path);
const isZip = (bytes) => bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3 && bytes[3] === 4;

function unzip(content) {
  try {
    const files = unzipSync(content, { filter: ({ name }) => isUsed(name) || isText(name) });
    return Object.entries(files).map(([name, bytes]) => [fixName(name).replaceAll("\\", "/"), bytes]);
  } catch {
    throw new UserError("這不是可以匯入的 zip 檔。");
  }
}

const readText = (bytes) => strFromU8(bytes).replace(/^\ufeff/, "").replace(/\r\n/g, "\n");

// sources 是使用者選的檔案：zip 檔、txt 或 md 檔，或整個資料夾裡的檔案。檔案的種類看內容決定，不看檔名。
// 回傳 {books: 匯入了哪些小說, preferences: 閱讀設定（沒有時是 null）, texts: 還要確認的小說文本 [{name, text}], skipped: 讀不出文字的檔案}
export async function restore(sources) {
  // 一個 zip 或一次選的其他檔案是一包，有「小說資訊.md」的才是這個 App 匯出的書庫
  const loose = [];
  const packs = [loose];
  const skipped = [];
  for (const file of sources) {
    const path = file.webkitRelativePath || file.name;
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (isZip(bytes) && !file.webkitRelativePath) {
      const inside = unzip(bytes);
      if (inside.some(([name]) => isUsed(name) || isText(name))) packs.push(inside);
      else skipped.push(file.name);
    } else if (isUsed(path) || isText(path)) loose.push([path, bytes]);
    else if (!file.webkitRelativePath) skipped.push(file.name);
  }
  const isLibrary = (pack) => pack.some(([path]) => path.split("/").at(-1) === library.INFO);
  const files = packs.filter(isLibrary).flat();
  const texts = [];
  for (const [path, bytes] of packs.flatMap((pack) => (isLibrary(pack) ? pack.filter(([name]) => /\.txt$/i.test(name)) : pack))) {
    if (!isText(path) || !bytes.length) continue;
    const text = decodeText(bytes);
    if (text?.trim()) texts.push({ name: path.split("/").at(-1).replace(/\.(?:txt|md|text)$/i, ""), text });
    else skipped.push(path.split("/").at(-1));
  }
  // 依檔案所在的位置分類，不管外面多包了幾層資料夾
  const books = files.filter(([path]) => path.split("/").at(-1) === library.INFO).map(([path]) => path.slice(0, -library.INFO.length));
  if (!books.length && !texts.length) throw new UserError("這些檔案裡沒有找到小說。可以選 txt、md 檔，或之前匯出的 zip 檔。");
  const inside = (folder) => new Map(files.filter(([path]) => path.startsWith(folder) && path.endsWith(".md")).map(([path, bytes]) => [path.slice(folder.length), readText(bytes)]));
  const named = (folder) => files.flatMap(([path, bytes]) => (path.split("/").at(-2) === folder ? [[path.split("/").at(-1), bytes]] : []));

  const imported = await store.change(() => {
    const ids = books.map((folder) => library.importBook(inside(folder)));
    drafts.importFiles(new Map(named(drafts.ROOT).map(([name, bytes]) => [name, readText(bytes)])));
    return ids;
  });
  for (const [name, bytes] of named(FONTS)) {
    // 壞掉的字型不影響還原小說
    await fonts.saveFont(name, bytes.slice().buffer).catch((error) => { if (!(error instanceof UserError)) throw error; });
  }
  const preferences = files.find(([path]) => path.split("/").at(-1) === PREFERENCES);
  return { books: imported, preferences: preferences ? JSON.parse(readText(preferences[1])) : null, texts, skipped };
}
