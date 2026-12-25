// 備份、還原，以及從 Windows 版搬移書庫。
//
// 備份檔是 zip，裡面和 Windows 版的資料夾相同：書庫/、待存入/、圖片/、字型/，另外有 閱讀設定.json。不含 API 金鑰。
// 還原時不會覆蓋任何譯文：同一話內容不同時，較新的當主要版本，另一份留成舊版本。
import { listPictures, PICTURES } from "../pictures.js";
import { strFromU8, strToU8, zipSync } from "../vendor/fflate.js";
import { t } from "../i18n.js";
import * as drafts from "./drafts.js";
import { readBooks, unzip } from "./ebooks.js";
import { createEpub } from "./epub.js";
import { UserError } from "./errors.js";
import * as fonts from "./fonts.js";
import * as library from "./library.js";
import * as pictures from "./pictures.js";
import * as store from "./store.js";
import { timeName, timeText } from "./text.js";

const PREFERENCES = "閱讀設定.json";
const FONTS = "字型";
const RECORD = "備份紀錄.json";
const REMIND_DAYS = 7;
const DAY = 86_400_000;

const zip = (files) => new Blob([zipSync(Object.fromEntries(files), { level: 6 })], { type: "application/zip" });
const zipTexts = (files) => files.map(([path, text]) => [path, strToU8(text)]);

const packPictures = (files) => files.map(([name, bytes]) => [`${PICTURES}/${name}`, [bytes, { level: 0 }]]);

// type 是 epub（閱讀）、md（修改）或 zip（完整備份，可以再匯入）
export async function exportBook(ncode, type) {
  const name = library.exportName(ncode);
  if (type === "md") return { name: `${name}.md`, content: new Blob([library.exportText(ncode)], { type: "text/markdown" }) };
  if (type === "epub") {
    const book = library.exportChapters(ncode);
    const used = await pictures.collect(book.chapters.map(({ lines }) => lines.join("\n")));
    return { name: `${name}.epub`, content: createEpub({ ...book, pictures: used }) };
  }
  const { files } = library.exportFiles(ncode);
  return { name: `${name} ${t("備份")} ${timeText().slice(0, 10)}.zip`, content: zip([...zipTexts(files), ...packPictures(await pictures.collect(files.map(([, text]) => text)))]) };
}

// preferences 是頁面的閱讀設定和讀到的位置
export async function create(preferences) {
  const books = library.listBooks().flatMap(({ id }) => library.exportFiles(id).files.map(([path, text]) => [`書庫/${path}`, text]));
  const files = zipTexts([...books, ...drafts.exportFiles(), [PREFERENCES, JSON.stringify(preferences, null, 2)]]);
  files.push(...packPictures(await pictures.collect(books.map(([, text]) => text))));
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

const readText = (bytes) => strFromU8(bytes).replace(/^\ufeff/, "").replace(/\r\n/g, "\n");

const isInfo = ([path]) => path.split("/").at(-1) === library.INFO;

const nameOf = (path) => path.split("/").at(-1);
// 放在某個資料夾裡的檔案，不管外面多包了幾層資料夾
const findIn = (files, folder) => files.flatMap(([path, bytes]) => (path.split("/").at(-2) === folder ? [[nameOf(path), bytes]] : []));
const findPreferences = (files) => files.find(([path]) => nameOf(path) === PREFERENCES);

let opened = []; // 已經打開、等使用者確認的書庫。每一項是 [[路徑, 內容]]

// 一個書庫裡有哪些小說，讓使用者選擇。folder 是小說在檔案裡的位置
function describePack(files, id, name) {
  const books = files.filter(isInfo).map(([path, bytes]) => {
    const folder = path.slice(0, -library.INFO.length);
    const { title, fields } = library.parseFields(readText(bytes));
    const chapters = library.listChapters(files.flatMap(([inner]) => (inner.startsWith(folder) ? [inner.slice(folder.length)] : [])));
    const saved = library.listBooks().find((book) => book.id === fields.作品編號);
    const known = new Set(saved?.chapters.map(({ no }) => no));
    return { folder, title, chapters, isKnown: Boolean(saved), added: chapters.filter(({ no }) => !known.has(no)).length };
  });
  return { id, name, books, hasExtras: Boolean(findPreferences(files) || findIn(files, drafts.ROOT).length || findIn(files, FONTS).length) };
}

// 打開使用者選的檔案：之前匯出的 zip、各種電子書檔，或整個資料夾。檔案的種類看內容決定，不看檔名。這時還不會存入。
// 回傳 {packs: 之前匯出的書庫, texts: 其他小說, skipped: 讀不出小說的檔案, locked: 有防拷保護的說明}
export async function openFiles(sources) {
  const loose = []; // 直接選的檔案，或資料夾裡的檔案
  const packs = []; // 這個 App 匯出的書庫。有「小說資訊.md」的才是
  for (const file of sources) {
    const path = file.webkitRelativePath || file.name;
    const bytes = new Uint8Array(await file.arrayBuffer());
    const inside = file.webkitRelativePath ? null : unzip(bytes);
    if (inside?.some(isInfo)) packs.push({ name: file.name, files: inside });
    else loose.push([path, bytes]);
  }
  const isLibrary = loose.some(isInfo);
  if (isLibrary) packs.push({ name: loose[0][0].split("/")[0], files: loose });

  const texts = [];
  const skipped = [];
  const locked = [];
  for (const [path, bytes] of loose) {
    if (isLibrary && /\.(?:md|json|ttf|otf|woff2?|jpe?g|png|gif|webp|bmp)$/i.test(path)) continue;
    try {
      const found = await readBooks(path, bytes);
      // 放在哪個資料夾或壓縮檔裡，可以當成書名
      const from = path.includes("/") ? path.split("/")[0] : found.length > 1 ? path.replace(/\.\w+$/, "") : "";
      texts.push(...found.map((book) => ({ ...book, from })));
      if (!found.length) skipped.push(nameOf(path));
    } catch (error) {
      if (error instanceof UserError) locked.push(error.message);
      else skipped.push(nameOf(path)); // 檔案損壞
    }
  }
  if (!packs.length && !texts.length) throw new UserError(locked[0] ?? "這些檔案裡沒有找到小說。可以選 txt、epub、umd、jar、mobi、azw3、docx，或之前匯出的 zip 檔。rar、7z 請先解壓縮。");
  opened = packs.map(({ files }) => files);
  return { packs: packs.map(({ name, files }, i) => describePack(files, i, name)), texts, skipped, locked };
}

// 匯入打開的書庫裡選好的小說。folders 是小說在檔案裡的位置，hasExtras 是連同閱讀設定、字型和還沒存入的譯文。
// 回傳閱讀設定，沒有時是 null
export async function importPack(id, folders, hasExtras) {
  const files = opened[id];
  const books = folders.map((folder) => new Map(files.filter(([path]) => path.startsWith(folder) && path.endsWith(".md")).map(([path, bytes]) => [path.slice(folder.length), readText(bytes)])));
  const used = new Set(books.flatMap((book) => [...book.values()].flatMap(listPictures)));
  await pictures.save(findIn(files, PICTURES).filter(([name]) => used.has(name)));
  await store.change(() => {
    for (const book of books) library.importBook(book);
    if (hasExtras) drafts.importFiles(new Map(findIn(files, drafts.ROOT).map(([name, bytes]) => [name, readText(bytes)])));
  });
  if (!hasExtras) return null;
  for (const [name, bytes] of findIn(files, FONTS)) {
    // 壞掉的字型不影響匯入小說
    await fonts.saveFont(name, bytes.slice().buffer).catch((error) => { if (!(error instanceof UserError)) throw error; });
  }
  const preferences = findPreferences(files);
  return preferences ? JSON.parse(readText(preferences[1])) : null;
}
