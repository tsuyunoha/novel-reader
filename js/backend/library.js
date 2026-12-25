// 書庫：一本小說一個資料夾，一章一個 Markdown 檔。格式和 Windows 版相同，可以互相搬移。
//
// 書庫/書名_作品編號/
//     小說資訊.md
//     名詞對照表.md
//     目錄.md
//     分卷目錄.md
//     章節/0001_標題.md
//     章節/舊版本/0001_舊版_20261223-203000_標題.md
//
// 會修改書庫的函式都要在 store.change() 裡呼叫。
import { siteUrl as bookUrl } from "../links.js";
import { volumePlace } from "../split.js";
import { t } from "../i18n.js";
import { hasVolumes, numberContents } from "../volumes.js";
import { listPictures, readPicture, removePictures } from "../pictures.js";
import { UserError } from "./errors.js";
import * as store from "./store.js";
import { escapeRegExp, splitLines, timeName, timeText } from "./text.js";

export const ROOT = "書庫";
export const INFO = "小說資訊.md";
export const GLOSSARY = "名詞對照表.md";
export const TOC = "目錄.md";
export const VOLUMES = "分卷目錄.md";
export const CHAPTERS = "章節";
const OLD = "舊版本";
export const PASTED = "自行貼上";
const CONFIRMED = { page: "原網頁", manual: "自己確認", keep: "自己確認，不照目錄" };
const UNCONFIRMED = "還沒確認";
const PAGE_NO = "原網頁話數"; // 複製的網頁寫的話數，使用者改過話數後才需要記錄
const SAVED = "存入時間";
export const TERMS_SAVED = "對照表更新時間"; // 還原備份時，用來判斷哪一邊的譯名比較新
// n 開頭是「小説家になろう」的作品編號；x 開頭是其他小說，可能有別的網站的網址
export const BOOK_ID = /^(?:n\d+[a-z]+|x\d+)$/;
const CHAPTER_FILE = /^(\d{4,})_.*\.md$/;
const OLD_FILE = /^(\d{4,})_舊版_(\d{8}-\d{6}(?:-\d+)?)_.*\.md$/;

const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const pad = (number) => String(number).padStart(4, "0");
const siteUrl = (ncode, number) => (ncode.startsWith("n") ? `${bookUrl(ncode)}${number ? `${number}/` : ""}` : "");

// 照卷數排的章節不是從原網站來的，沒有對應的網頁
const chapterUrl = (ncode, no, title) => (volumePlace({ no, title }) ? "" : siteUrl(ncode, no));

export const safeName = (text) =>
  [...text.replace(/[\\/:*?"<>|\x00-\x1f]/g, "")].slice(0, 60).join("").replace(/^[ .]+|[ .]+$/g, "") || "未命名";

const bookFolders = () => store.listFolders().filter((path) => /^書庫\/[^/]+$/.test(path) && store.has(`${path}/${INFO}`)).sort(byText);

const findFolder = (ncode) => (BOOK_ID.test(ncode) ? bookFolders().find((path) => path.endsWith(`_${ncode}`)) : undefined);

function bookFolder(ncode) {
  const folder = findFolder(ncode);
  if (!folder) throw new UserError("書庫裡沒有這本小說。");
  return folder;
}

export const hasBook = (ncode) => Boolean(findFolder(ncode));

// 讀取開頭的「# 標題」和「- 名稱：內容」
export function parseFields(text) {
  const fields = Object.fromEntries([...text.matchAll(/^- ([^：\n]+)：(.*)$/gm)].map(([, key, value]) => [key, value.trim()]));
  return { title: text.match(/^# (.*)$/m)?.[1].trim() ?? "", fields };
}

export const formatFields = (title, fields) => `# ${title}\n\n${Object.entries(fields).map(([key, value]) => `- ${key}：${value}\n`).join("")}`;

// 小說

export function createBook(ncode, novel, found) {
  store.write(`${ROOT}/${safeName(found.title)}_${ncode}/${INFO}`, formatFields(found.title, {
    原文書名: novel.title, 作者: novel.author, 作品編號: ncode, 書名來源: found.source, 網址: siteUrl(ncode) || (found.url ?? ""),
  }));
  saveGlossary(ncode, found.terms);
}

const bookFiles = (folder) => store.listFolders().filter((path) => path === folder || path.startsWith(`${folder}/`))
  .flatMap((path) => store.list(path).map((name) => `${path}/${name}`));

export function removeBook(ncode) {
  for (const path of bookFiles(bookFolder(ncode))) store.remove(path);
}

const summaries = new Map(); // 路徑 → {text, value}，內容沒變就不用重新整理
function summary(path) {
  const text = store.read(path);
  if (summaries.get(path)?.text !== text) summaries.set(path, { text, value: summarize(text) });
  return summaries.get(path).value;
}

function summarize(text) {
  const { head, body } = splitText(text);
  const { title, fields } = parseFields(head);
  let sure;
  if ("話數" in fields) sure = Object.keys(CONFIRMED).find((origin) => CONFIRMED[origin] === fields.話數) ?? "";
  else sure = fields.網址 && fields.翻譯 !== PASTED ? "page" : ""; // 舊版工具存的：AI 翻譯的一定來自網頁
  return {
    title,
    original: fields.原文標題 ?? "",
    // 話數的依據：page 複製的網頁、manual 使用者填的、keep 和目錄不同但使用者要保留、空字串還沒確認
    sure,
    page_no: fields[PAGE_NO] ? Number(fields[PAGE_NO]) : null,
    isPictures: listPictures(body).length > 0 && removePictures(body).trim().length < 50, // 幾乎只有圖片的一章
  };
}

export const listBooks = () => bookFolders().map((folder) => {
  const { title, fields } = parseFields(store.read(`${folder}/${INFO}`));
  const old = Map.groupBy(oldFiles(folder), (file) => file.no);
  return {
    id: fields.作品編號 ?? "",
    title,
    original_title: fields.原文書名 ?? "",
    author: fields.作者 ?? "",
    source: fields.書名來源 ?? "",
    url: fields.網址 ?? siteUrl(fields.作品編號 ?? ""),
    chapters: chapterFiles(folder).map(({ no, path }) => ({
      no, ...summary(path),
      versions: (old.get(no) ?? []).map((file) => ({ id: file.version, ...summary(file.path) })),
    })),
  };
});

// 章節

function chapterFiles(folder) {
  const files = store.list(`${folder}/${CHAPTERS}`).flatMap((name) => {
    const match = name.match(CHAPTER_FILE);
    return match ? [{ no: Number(match[1]), path: `${folder}/${CHAPTERS}/${name}` }] : [];
  });
  return files.sort((a, b) => a.no - b.no);
}

// 舊版本，新的在前面。version 是被取代的時間
function oldFiles(folder, number) {
  const files = store.list(`${folder}/${CHAPTERS}/${OLD}`).flatMap((name) => {
    const match = name.match(OLD_FILE);
    return match ? [{ no: Number(match[1]), version: match[2], path: `${folder}/${CHAPTERS}/${OLD}/${name}` }] : [];
  });
  return files.filter(({ no }) => number === undefined || no === number).sort((a, b) => byText(b.version, a.version));
}

const allFiles = (folder) => [...chapterFiles(folder), ...oldFiles(folder)];

function splitText(text) {
  const at = text.indexOf("\n---\n");
  return at < 0 ? { head: text, body: "" } : { head: text.slice(0, at), body: text.slice(at + 5).replace(/^\n+|\n+$/g, "") };
}

function readFile(path) {
  const { head, body } = splitText(store.read(path));
  return { ...parseFields(head), body };
}

const formatChapter = ({ title, fields, body }) => `${formatFields(title, fields)}\n---\n\n${body}\n`;

function isSame(a, b) {
  const [first, second] = [splitText(a), splitText(b)];
  return first.body === second.body && parseFields(first.head).title === parseFields(second.head).title;
}

const findCurrent = (folder, number) => chapterFiles(folder).find(({ no }) => no === number)?.path;

function findFile(folder, number, version) {
  const path = version ? oldFiles(folder, number).find((file) => file.version === version)?.path : findCurrent(folder, number);
  if (!path) throw new UserError("書庫裡沒有這一章或這個版本。");
  return path;
}

export function readChapter(ncode, number, version) {
  const folder = bookFolder(ncode);
  const { title, fields, body } = readFile(findFile(folder, number, version));
  return {
    title,
    original_title: fields.原文標題 ?? "",
    url: fields.網址 ?? "",
    model: fields.翻譯 ?? "",
    lines: body.split("\n\n"),
    versions: oldFiles(folder, number).map((file) => ({ id: file.version, model: readFile(file.path).fields.翻譯 ?? "" })),
  };
}

// 原文單獨的空行只是網頁排版，連續兩行以上才當作場景分隔，用一個全形空格表示
const formatBody = (lines) => lines.join("\n").replace(/\n{3,}/g, "\n　\n").split("\n").filter(Boolean).join("\n\n");

export function saveChapter(ncode, number, chapter) {
  putChapter(bookFolder(ncode), number, formatChapter({
    title: chapter.title,
    fields: {
      原文標題: chapter.original_title, 網址: chapterUrl(ncode, number, chapter.title), 翻譯: chapter.model,
      話數: CONFIRMED[chapter.origin] ?? UNCONFIRMED, [SAVED]: timeText(),
    },
    body: formatBody(chapter.lines),
  }));
}

// 書庫裡是不是已經有內容相同的譯文
export function hasText(ncode, lines) {
  const body = formatBody(lines);
  return hasBook(ncode) && allFiles(bookFolder(ncode)).some(({ path }) => splitText(store.read(path)).body === body);
}

// 存成目前的版本。原本的內容不同時，保留成舊版本
function putChapter(folder, number, text) {
  const current = findCurrent(folder, number);
  if (current && !isSame(store.read(current), text)) storeOld(folder, number, timeName(), store.read(current));
  for (const { path } of oldFiles(folder, number)) if (isSame(store.read(path), text)) store.remove(path); // 已經是目前的版本，不用重複保留
  writeChapter(folder, number, text);
}

function writeChapter(folder, number, text) {
  const old = findCurrent(folder, number);
  const path = `${folder}/${CHAPTERS}/${pad(number)}_${safeName(parseFields(splitText(text).head).title)}.md`;
  if (old && old !== path) store.remove(old);
  store.write(path, text);
}

function storeOld(folder, number, version, text) {
  const files = oldFiles(folder, number);
  if (files.some(({ path }) => isSame(store.read(path), text))) return;
  let name = version;
  for (let count = 2; files.some((file) => file.version === name); count += 1) name = `${version}-${count}`;
  store.write(`${folder}/${CHAPTERS}/${OLD}/${pad(number)}_舊版_${name}_${safeName(parseFields(splitText(text).head).title)}.md`, text);
}

export function changeVersion(ncode, number, version, action) {
  const folder = bookFolder(ncode);
  const path = findFile(folder, number, version);
  if (action === "restore") putChapter(folder, number, store.read(path));
  else store.remove(path);
}

// 刪除一話，連同它的舊版本
export function removeChapter(ncode, number) {
  const folder = bookFolder(ncode);
  store.remove(findFile(folder, number));
  for (const { path } of oldFiles(folder, number)) store.remove(path);
}

// 舊版工具存的章節沒有記錄時間，當成最早存入的
const savedTime = (text) => parseFields(splitText(text).head).fields[SAVED] ?? "";

// 只剩舊版本的話數，把最新的一份當成目前的版本
function promoteOld(folder) {
  const current = new Set(chapterFiles(folder).map(({ no }) => no));
  for (const number of new Set(oldFiles(folder).map(({ no }) => no))) {
    if (!current.has(number)) putChapter(folder, number, store.read(oldFiles(folder, number)[0].path));
  }
}

// 更正話數。moves 是 [{no, version, to}]，version 是 null 代表目前的版本，manual 代表是使用者自己填的話數。
// 同一話有好幾份時，最新存入的當主要版本，其他的留成舊版本，不會覆蓋任何譯文
export function moveChapters(ncode, moves) {
  const folder = bookFolder(ncode);
  const toc = readToc(ncode);
  const listed = new Set(Object.values(toc));
  const now = timeName();
  const items = moves.map((move) => {
    const path = findFile(folder, move.no, move.version);
    const { title, fields, body } = readFile(path);
    if (ncode.startsWith("n")) fields.網址 = chapterUrl(ncode, move.to, title);
    // 使用者填的話數可能有誤，所以留著原文標題和原網頁的話數，之後才能檢查
    if (move.isPlace) {
      // 以前沒有分卷就對照，可能把別篇的標題記成這一篇的原文標題
      if (!ncode.startsWith("n") && listed.has(fields.原文標題)) fields.原文標題 = "";
    } else if (!move.manual) fields.原文標題 = toc[move.to] ?? fields.原文標題 ?? "";
    const known = summary(path);
    // 自動排好的話數被改掉之前，先記下目錄上的標題
    if (move.manual && !known.original && !["manual", "keep"].includes(known.sure)) fields.原文標題 = toc[move.no] ?? "";
    const pageNo = known.sure === "page" ? move.no : known.page_no;
    delete fields[PAGE_NO];
    if (pageNo === move.to) fields.話數 = CONFIRMED.page;
    else {
      fields.話數 = move.manual ? CONFIRMED.manual : UNCONFIRMED;
      if (pageNo) fields[PAGE_NO] = pageNo;
    }
    return { path, move, text: formatChapter({ title, fields, body }) };
  });
  for (const { path } of items) store.remove(path);
  // 先放目前的版本，再放舊版本
  for (const { move, text } of [...items.filter(({ move }) => !move.version), ...items.filter(({ move }) => move.version)]) {
    const path = findCurrent(folder, move.to);
    const current = path && store.read(path);
    if (!move.version && (!current || savedTime(text) >= savedTime(current))) putChapter(folder, move.to, text);
    else if (!current || !isSame(current, text)) storeOld(folder, move.to, move.version || now, text);
  }
  promoteOld(folder);
}

// 使用者確定要保留的話數，之後不再提醒和目錄不符
export function keepNumbers(ncode, numbers) {
  for (const { no, path } of allFiles(bookFolder(ncode))) {
    if (!numbers.includes(no)) continue;
    const file = readFile(path);
    file.fields.話數 = CONFIRMED.keep;
    store.write(path, formatChapter(file));
  }
}

// 從檔案的路徑（從書名資料夾開始）列出有哪些章節
export const listChapters = (paths) => paths.flatMap((path) => {
  const [folder, name, ...rest] = path.split("/");
  const match = folder === CHAPTERS && !rest.length && name?.match(CHAPTER_FILE);
  return match ? [{ no: Number(match[1]), title: name.slice(match[1].length + 1, -3) }] : [];
}).sort((a, b) => a.no - b.no);

// 記下小說的來源網址，任何網站都可以。空字串是拿掉
export function setUrl(ncode, url) {
  const path = `${bookFolder(ncode)}/${INFO}`;
  const { title, fields } = parseFields(store.read(path));
  store.write(path, formatFields(title, { ...fields, 網址: url }));
}

// 設定或更換小說對應的原網站作品，之後才能用目錄確認話數
export function linkBook(book, ncode, novel) {
  if (hasBook(ncode)) throw new UserError(`書庫裡已經有同一部小說《${parseFields(store.read(`${bookFolder(ncode)}/${INFO}`)).title}》，不能再對應一次。`);
  const from = bookFolder(book);
  const { title, fields } = parseFields(store.read(`${from}/${INFO}`));
  const folder = `${ROOT}/${safeName(title)}_${ncode}`;
  for (const path of bookFiles(from)) {
    const text = store.read(path);
    store.remove(path);
    if (path !== `${from}/${TOC}`) store.write(folder + path.slice(from.length), text); // 之前貼的是另一部小說的目錄
  }
  store.write(`${folder}/${INFO}`, formatFields(title, { ...fields, 原文書名: novel.title, 作者: novel.author, 作品編號: ncode, 網址: siteUrl(ncode) }));
  for (const { no, path } of allFiles(folder)) {
    // 以前的話數沒有和這部作品對照過
    const file = readFile(path);
    file.fields.網址 = chapterUrl(ncode, no, file.title);
    file.fields.話數 = UNCONFIRMED;
    delete file.fields[PAGE_NO];
    store.write(path, formatChapter(file));
  }
}

// 原網站的目錄：由使用者貼上，用來確認每一話的話數

export const parseToc = (text) => Object.fromEntries([...text.matchAll(/^\| (\d+) \| (.*) \|$/gm)].map(([, no, title]) => [Number(no), title]));

export const readToc = (ncode) => parseToc(store.read(`${bookFolder(ncode)}/${TOC}`) ?? "");

// 把貼上的目錄併入已經存過的目錄
export function saveToc(ncode, episodes) {
  if (!Object.keys(episodes).length) return;
  const toc = readToc(ncode);
  for (const [no, title] of Object.entries(episodes)) toc[Number(no)] = title.replace(/[|\r\n]/g, "｜").trim();
  const rows = Object.entries(toc).map(([no, title]) => `| ${no} | ${title} |\n`).join("");
  store.write(`${bookFolder(ncode)}/${TOC}`, `# 目錄\n\n| 話數 | 原文標題 |\n| --- | --- |\n${rows}`);
}

// 分卷的目錄，回傳 [{no, group, title}]。位置用 js/volumes.js 決定，所以只存卷名和標題
export const parseVolumes = (text) => numberContents([...text.matchAll(/^\| (.*) \| (.*) \|$/gm)].slice(2).map(([, group, title]) => ({ group, title })));

export const readVolumes = (ncode) => parseVolumes(store.read(`${bookFolder(ncode)}/${VOLUMES}`) ?? "");

// 每次都換成新的，才不會留下已經刪掉的。空的是拿掉
export function saveVolumes(ncode, contents) {
  const path = `${bookFolder(ncode)}/${VOLUMES}`;
  const clean = (text) => text.replace(/[|\r\n]/g, "｜").trim();
  if (contents.length) store.write(path, `# 分卷目錄\n\n| 卷 | 標題 |\n| --- | --- |\n${contents.map(({ group, title }) => `| ${clean(group)} | ${clean(title)} |\n`).join("")}`);
  else if (store.has(path)) store.remove(path);
}

// 名詞對照表

const TERM_COLUMNS = { ja: "日文", zh: "中文", type: "類型", source: "來源", old: "舊譯名" };

export function parseGlossary(text) {
  return splitLines(text).flatMap((line) => {
    const cells = line.trim().replace(/^\|+|\|+$/g, "").split("|").map((cell) => cell.trim());
    // 舊版工具存的沒有「舊譯名」這一欄
    if (![4, 5].includes(cells.length) || cells[0] === "日文" || cells[0].startsWith("--")) return [];
    return [Object.fromEntries(Object.keys(TERM_COLUMNS).map((key, i) => [key, cells[i] ?? ""]))];
  });
}

export const readGlossary = (ncode) => ({ terms: parseGlossary(store.read(`${bookFolder(ncode)}/${GLOSSARY}`) ?? "") });

export function saveGlossary(ncode, terms, time = timeText()) {
  const folder = bookFolder(ncode);
  const rows = terms.map((term) => `| ${Object.keys(TERM_COLUMNS).map((key) => (term[key] ?? "").replace(/[|\r\n]/g, " ").trim()).join(" | ")} |\n`).join("");
  store.write(`${folder}/${GLOSSARY}`, `# 名詞對照表\n\n| ${Object.values(TERM_COLUMNS).join(" | ")} |\n| --- | --- | --- | --- | --- |\n${rows}`);
  const { title, fields } = parseFields(store.read(`${folder}/${INFO}`));
  if (time) store.write(`${folder}/${INFO}`, formatFields(title, { ...fields, [TERMS_SAVED]: time }));
}

// 把新找到的名詞加進 terms，已經有的不改。從譯文整理的名詞可能沒有日文，知道後再補上。回傳加了幾個
export function mergeTerms(terms, found) {
  let added = 0;
  for (const term of found) {
    if (term.ja && terms.some((item) => item.ja === term.ja)) continue;
    const same = terms.filter((item) => item.zh === term.zh);
    const blank = same.find((item) => !item.ja);
    if (term.ja && blank) blank.ja = term.ja;
    else if (term.ja || !same.length) {
      terms.push({ ...term });
      added += 1;
    }
  }
  return added;
}

// 重新讀取再加入，才不會蓋掉使用者同時做的修改
export function addTerms(ncode, found) {
  if (!found.length) return 0;
  const { terms } = readGlossary(ncode);
  const added = mergeTerms(terms, found);
  saveGlossary(ncode, terms);
  return added;
}

// 儲存使用者修改的對照表，改過的譯名記在「舊譯名」。loaded 是頁面打開時就有的 [日文, 中文]
export function updateGlossary(ncode, rows, loaded) {
  const terms = [];
  for (const row of rows) {
    const term = Object.fromEntries(Object.keys(TERM_COLUMNS).map((key) => [key, row[key].trim()]));
    if (!term.zh) continue;
    const old = [...term.old.split(/[、,，]/).map((name) => name.trim()), row.before];
    term.old = [...new Set(old.filter((name) => name && name !== term.zh))].join("、");
    terms.push(term);
  }
  // 頁面打開後才由翻譯加入的名詞，不能因為頁面上沒有就刪掉
  const seen = new Set(loaded.map((pair) => JSON.stringify(pair)));
  mergeTerms(terms, readGlossary(ncode).terms.filter((term) => !seen.has(JSON.stringify([term.ja, term.zh]))));
  saveGlossary(ncode, terms);
}

// 把第 first～last 話裡的舊譯名換成目前的譯名。apply 是 false 時只計算會改幾處
export function renameTerms(ncode, first, last, apply) {
  const { terms } = readGlossary(ncode);
  const current = new Set(terms.map((term) => term.zh));
  const changes = new Map();
  const skipped = [];
  for (const term of terms) {
    for (const name of term.old.split("、").filter(Boolean)) {
      // 一個字的容易誤換到其他詞；和別的名詞相同的，分不出是哪一個
      if ([...name].length < 2 || current.has(name) || (changes.get(name) ?? term.zh) !== term.zh) skipped.push(name);
      else changes.set(name, term.zh);
    }
  }
  const result = { changes: [], chapters: [], skipped };
  if (!changes.size) return result;
  // 目前的譯名也一起比對但不改，「露露」改成「露露亞」時，已經是「露露亞」的才不會再換一次
  const words = new Map([...[...current].map((name) => [name, name]), ...changes]);
  const pattern = new RegExp([...words.keys()].sort((a, b) => b.length - a.length).map(escapeRegExp).join("|"), "g");
  const counts = new Map([...changes.keys()].map((name) => [name, 0]));
  const folder = bookFolder(ncode);
  for (const { no, version, path } of allFiles(folder)) {
    if (no < first || no > last) continue;
    const { title, fields, body } = readFile(path);
    const found = (`${title}\n${removePictures(body)}`.match(pattern) ?? []).filter((word) => changes.has(word));
    if (!found.length) continue;
    for (const word of found) counts.set(word, counts.get(word) + 1);
    result.chapters.push({ no, title, count: found.length, old: Boolean(version) });
    if (!apply) continue;
    const replace = (text) => text.replace(pattern, (word) => words.get(word));
    const text = formatChapter({ title: replace(title), fields, body: body.split("\n\n").map((line) => (readPicture(line) ? line : replace(line))).join("\n\n") });
    if (version) store.write(path, text);
    else writeChapter(folder, no, text);
  }
  result.changes = [...counts].filter(([, count]) => count).map(([name, count]) => ({ before: name, after: changes.get(name), count }));
  return result;
}

// 全部章節的標題和內文，用來整理名詞
export const readAllText = (ncode) => chapterFiles(bookFolder(ncode)).map(({ path }) => {
  const { title, body } = readFile(path);
  return `${title}\n${removePictures(body)}`;
}).join("\n");

// 書庫裡所有的文字檔，用來找出用到哪些圖片
export const listTexts = () => bookFolders().flatMap(bookFiles).map((path) => store.read(path));

// 匯入匯出

// 一本小說的檔案，路徑從書名資料夾開始
export function exportFiles(ncode) {
  const folder = bookFolder(ncode);
  return { name: folder.slice(ROOT.length + 1), files: bookFiles(folder).map((path) => [path.slice(ROOT.length + 1), store.read(path)]) };
}

export function exportText(ncode) {
  const folder = bookFolder(ncode);
  const { title, fields } = parseFields(store.read(`${folder}/${INFO}`));
  const chapters = chapterFiles(folder).map(({ path }) => {
    const chapter = readFile(path);
    return `\n## ${chapter.title}\n\n${removePictures(chapter.body).replace(/\n{3,}/g, "\n\n").replace(/^## /gm, "### ")}\n`;
  });
  return formatFields(title, fields) + chapters.join("");
}

// 做成電子書用的內容。group 是分卷的名稱，沒有分卷時是空字串
export function exportChapters(ncode) {
  const folder = bookFolder(ncode);
  const { title, fields } = parseFields(store.read(`${folder}/${INFO}`));
  const files = chapterFiles(folder).map(({ no, path }) => ({ no, ...readFile(path) }));
  const isPlaced = hasVolumes(files);
  const groups = new Map(readVolumes(ncode).map(({ no, group }) => [no, group]));
  const groupOf = (chapter) => {
    const place = isPlaced && volumePlace(chapter);
    return place ? t("第 {0} 卷", place.volume) : isPlaced ? groups.get(chapter.no) ?? "" : "";
  };
  return {
    id: ncode, title, author: fields.作者 ?? "",
    chapters: files.map((chapter) => ({ title: chapter.title, group: groupOf(chapter), lines: chapter.body.split("\n\n") })),
  };
}

// 匯出的檔名：書名和有哪幾卷或哪幾話，例如「書名 第1-25卷」
export function exportName(ncode) {
  const folder = bookFolder(ncode);
  const chapters = chapterFiles(folder).map(({ no, path }) => ({ no, title: summary(path).title }));
  const volumes = chapters.flatMap((chapter) => volumePlace(chapter)?.volume ?? []);
  const [first, last] = volumes.length ? [volumes[0], volumes.at(-1)] : [chapters[0]?.no, chapters.at(-1)?.no];
  const range = first === undefined ? ""
    : volumes.length ? (first === last ? t("第{0}卷", first) : t("第{0}-{1}卷", first, last))
    : first === last ? t("第{0}話", first) : t("第{0}-{1}話", first, last);
  return [safeName(parseFields(store.read(`${folder}/${INFO}`)).title), range].filter(Boolean).join(" ");
}

// 匯入一本小說，files 是「從書名資料夾開始的路徑 → 文字」。已經有同一本時合併：
// 較新的譯名和章節當主要的，內容不同的另一份留成舊版本，不會弄丟任何譯文
export function importBook(files) {
  const { title, fields } = parseFields(files.get(INFO));
  const ncode = fields.作品編號 ?? "";
  if (!title || !BOOK_ID.test(ncode)) throw new UserError(`檔案裡沒有正確的「${INFO}」。`);
  const isNew = !hasBook(ncode);
  if (isNew) store.write(`${ROOT}/${safeName(title)}_${ncode}/${INFO}`, files.get(INFO));
  const folder = bookFolder(ncode);

  const time = fields[TERMS_SAVED] ?? "";
  const known = parseFields(store.read(`${folder}/${INFO}`)).fields[TERMS_SAVED] ?? "";
  const lists = [readGlossary(ncode).terms, parseGlossary(files.get(GLOSSARY) ?? "")];
  if (time >= known) lists.reverse();
  mergeTerms(...lists);
  saveGlossary(ncode, lists[0], time > known ? time : known);
  saveToc(ncode, { ...parseToc(files.get(TOC) ?? ""), ...readToc(ncode) });
  if (files.has(VOLUMES) && !store.has(`${folder}/${VOLUMES}`)) store.write(`${folder}/${VOLUMES}`, files.get(VOLUMES));

  const chapters = [...files].filter(([path]) => path.startsWith(`${CHAPTERS}/`)).map(([path, text]) => [path.slice(CHAPTERS.length + 1), text]);
  // 先放目前的版本，再放舊版本
  for (const [name, text] of chapters) if (CHAPTER_FILE.test(name)) addVersion(ncode, name, text);
  for (const [name, text] of chapters) if (name.startsWith(`${OLD}/`)) addVersion(ncode, name, text);
  return ncode;
}

// 加入一份別處來的章節，name 是在「章節」資料夾裡的路徑。
// 較新的當目前的版本，內容不同的另一份留成舊版本
export function addVersion(ncode, name, text) {
  const folder = bookFolder(ncode);
  const [, main] = name.match(CHAPTER_FILE) ?? [];
  const [, old, version] = (name.startsWith(`${OLD}/`) && name.slice(OLD.length + 1).match(OLD_FILE)) || [];
  if (!main && !old) return;
  const number = Number(main ?? old);
  const path = findCurrent(folder, number);
  const current = path && store.read(path);
  const [mine, theirs] = [current ? savedTime(current) : "", savedTime(text)];
  if (!current || (main && (!mine || !theirs || theirs >= mine))) putChapter(folder, number, text);
  else if (!isSame(current, text)) storeOld(folder, number, version ?? timeName(theirs), text);
}

// 同步用

// 一本小說的資料夾，files 是「從書名資料夾開始的路徑 → 文字」
export function readFolder(ncode) {
  const folder = bookFolder(ncode);
  return { folder, files: new Map(bookFiles(folder).map((path) => [path.slice(folder.length + 1), store.read(path)])) };
}

// 合併後同一話可能有好幾個檔案（兩邊的標題不同），最新存入的當目前的版本，其他的留成舊版本
export function settleChapters(ncode) {
  const folder = bookFolder(ncode);
  for (const [number, files] of Map.groupBy(chapterFiles(folder), ({ no }) => no)) {
    if (files.length < 2) continue;
    const [first, ...rest] = files.map(({ path }) => ({ path, text: store.read(path) })).sort((a, b) => byText(savedTime(b.text), savedTime(a.text)));
    for (const { path, text } of rest) {
      store.remove(path);
      if (!isSame(first.text, text)) storeOld(folder, number, timeName(savedTime(text) || undefined), text);
    }
  }
  // 兩台裝置各自留下的同一份舊版本，只留一份
  for (const files of Map.groupBy(oldFiles(folder), ({ no }) => no).values()) {
    files.forEach(({ path }, i) => {
      if (files.slice(i + 1).some((file) => isSame(store.read(file.path), store.read(path)))) store.remove(path);
    });
  }
  promoteOld(folder);
}
