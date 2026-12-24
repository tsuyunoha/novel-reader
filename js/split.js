// 把一大段譯文切成一話一話。每一話是 {number, title, text}，number 是 null 代表標題沒有寫話數。

import { t } from "./i18n.js";
const DIGITS = { 零: 0, "〇": 0, 一: 1, 二: 2, 兩: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const UNITS = { 十: 10, 百: 100, 千: 1000 };
const NUMBER = "\\d+|[零〇一二兩两三四五六七八九十百千]+";
const EPISODE = new RegExp(`^第\\s*(${NUMBER})\\s*[話话章回節节集]\\s*(.*)$`);
const EPISODE_WITH_GAP = new RegExp(`^第\\s*(?:${NUMBER})\\s*[話话章回節节集](?:$|[\\s:.、\\-—–|])`);
const KOREAN = /^제?\s*(\d+)\s*[화장회편](?:$|[\s:.\-—–])/;
const ENGLISH = /^(?:chapter|episode|ep\.?|chapitre|[ée]pisode|kapitel|folge|cap[ií]tulo|epis[oó]dio|chương|bab|ตอนที่|บทที่)\s*(\d+)(?:$|[\s:.\-—–]+(.*)$)/i; // 英文和其他把話數寫在後面的語言
const SPECIAL = new RegExp(
  `^(?:序章|序幕|楔子|終章|终章|尾聲|尾声|最終[話章回]|番外[篇編编]?|外傳|外传|幕間|間章|閒話|閑話|特別篇|特别篇|後日談|プロローグ|エピローグ|프롤로그|에필로그|외전|prologue|epilogue|prólogo|epílogo|prolog|epilog)\\s*(?:${NUMBER})?(?:$|[\\s:.\\-—–])`, "i");
const PLAIN_NUMBER = /^(\d+)(?:[.、]\s*|\s+)(\S.*)$/;
const SECTIONS = /^#+\s*(作者前言|本文|作者後記)$/;

export function toNumber(text) {
  if (/^\d+$/.test(text)) return Number(text);
  if (!/[十百千]/.test(text)) return Number([...text].map((char) => DIGITS[char]).join(""));
  let total = 0;
  let digit = 0;
  for (const char of text) {
    if (char in UNITS) {
      total += (digit || 1) * UNITS[char];
      digit = 0;
    } else digit = DIGITS[char];
  }
  return total + digit;
}

const cleanTitle = (line) => line.trim().replace(/^#+\s*/, "").replace(/^\*\*(.+)\*\*$/, "$1").replace(/^【(.+)】$/, "$1").trim();

// 這一行是標題時回傳 {number, title}，否則回傳 null。內文提到「第三話」的句子不算標題。
export function readHeading(line) {
  const title = cleanTitle(line);
  const text = title.normalize("NFKC");
  if (!text || text.length > 60) return null;

  const episode = text.match(EPISODE);
  if (episode) {
    const quoted = /^[「『(].*[」』)]$/.test(episode[2]);
    const short = text.length <= 30 && !/[。,!?…」』]/.test(text);
    const isTitle = (EPISODE_WITH_GAP.test(text) && !/[。,]$/.test(text)) || quoted || short;
    return isTitle ? { number: toNumber(episode[1]), title } : null;
  }
  const korean = text.length <= 40 && text.match(KOREAN);
  if (korean) return { number: Number(korean[1]), title };
  const english = text.match(ENGLISH);
  if (english) return /[.,]$/.test(text) ? null : { number: Number(english[1]), title };
  return SPECIAL.test(text) && !/[。,]$/.test(text) ? { number: null, title } : null;
}

// 標題寫的是第幾話；不是標題或沒有寫時回傳 null。也看得懂「12　手紙」「【12】」這種寫法。
export function headingNumber(line) {
  const heading = readHeading(line);
  if (heading) return heading.number;
  const text = cleanTitle(line).normalize("NFKC");
  const match = text.length <= 40 && !/[。!?」]$/.test(text) && text.match(/^[#【[(]?\s*(\d+)\s*(?:$|[\])】話.:、]|\s)/);
  return match ? Number(match[1]) : null;
}

function findHeadings(lines) {
  const found = new Map();
  // 有兩個以上的「## 標題」時，照 Markdown 的標題切，例如這個工具匯出的單一檔案
  const markdown = lines.flatMap((line, i) => (/^##\s+\S/.test(line) && !SECTIONS.test(line.trim()) ? [i] : []));
  if (markdown.length > 1) {
    for (const i of markdown) found.set(i, readHeading(lines[i]) ?? { number: null, title: cleanTitle(lines[i]) });
    return found;
  }
  lines.forEach((line, i) => {
    const heading = readHeading(line);
    if (heading) found.set(i, heading);
  });
  if ([...found.values()].some((heading) => heading.number !== null)) return found;

  // 都沒有「第 N 話」時，再看有沒有「1　標題」「2　標題」這種連續的編號
  const plain = new Map();
  let last = null;
  lines.forEach((line, i) => {
    const title = cleanTitle(line);
    const match = title.normalize("NFKC").match(PLAIN_NUMBER);
    if (!match || title.length > 40 || (last !== null && Number(match[1]) !== last + 1)) return;
    last = Number(match[1]);
    plain.set(i, { number: last, title });
  });
  return plain.size > 1 ? new Map([...found, ...plain].sort((a, b) => a[0] - b[0])) : found;
}

// 回傳 {chapters, before, empty}：切好的章節、第一個標題之前的文字、略過了幾個沒有內文的標題
export function splitChapters(source) {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const headings = [...findHeadings(lines)];
  const body = (from, to) => lines.slice(from, to)
    .map((line) => line.replace(/^#+\s*(作者前言|本文|作者後記)\s*$/, "## $1")).join("\n").trim();
  const all = headings.map(([line, heading], i) => ({ ...heading, line, text: body(line + 1, headings[i + 1]?.[0]) }));
  const chapters = all.filter((chapter) => chapter.text);
  return { chapters, before: body(0, headings[0]?.[0]), empty: all.length - chapters.length };
}

async function decode(file) {
  const bytes = await file.arrayBuffer();
  const start = new Uint8Array(bytes.slice(0, 2));
  if (start[0] === 0xff && start[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  for (const encoding of ["utf-8", "big5", "gb18030"]) {
    try {
      return new TextDecoder(encoding, { fatal: true }).decode(bytes);
    } catch { /* 換下一種編碼 */ }
  }
  throw new Error(t("看不懂「{0}」的文字編碼，請另存成 UTF-8 再試一次。", file.name));
}

// 讀取多個 txt、md 檔，回傳依檔名排好的 [{name, text}]
export async function readFiles(files) {
  const sorted = [...files].sort((a, b) => a.name.localeCompare(b.name, "zh-Hant", { numeric: true }));
  return Promise.all(sorted.map(async (file) => ({ name: file.name.replace(/\.\w+$/, ""), text: await decode(file) })));
}

let lastId = 0;

// 把 [{name, text, originals}] 切成一話一話，回傳 {chapters, notes}。一份內容可以是一話，也可以有很多話。
// originals 是 Map(第幾行 → 日文標題)，用來和原網站的目錄對照。
// page 是網頁寫明的 {no, title}，有的話整份內容就是那一話
export function parseChapters(sources, page = null) {
  const chapters = [];
  const singles = [];
  let empty = 0;
  let before = "";
  const add = (chapter) => {
    chapters.push({ original: "", ...chapter, id: lastId += 1, size: chapter.text.replace(/\s/g, "").length });
    return chapters.at(-1);
  };
  for (const { name, text, originals } of sources) {
    if (page) {
      add({ number: null, page: page.no, title: page.title, text });
      continue;
    }
    const withOriginal = ({ line, ...chapter }) => ({ ...chapter, original: originals?.get(line) ?? "" });
    const exported = text.replace(/\r\n?/g, "\n").match(/^# (.+)\n([\s\S]*?)\n---\n([\s\S]*)$/);
    if (exported) {
      const original = exported[2].match(/^- 原文標題：(.*)$/m)?.[1] ?? "";
      singles.push([name, add({ number: null, title: exported[1], original, text: exported[3].trim() })]);
      continue;
    }
    const split = splitChapters(text);
    if (split.chapters.length > 1) {
      split.chapters.forEach((chapter) => add(withOriginal(chapter)));
      empty += split.empty;
      if (sources.length === 1) before = split.before;
      continue;
    }
    // 開頭的文字也算這一話的內容，避免漏掉
    const chapter = split.chapters[0] && !split.before ? split.chapters[0] : guessHeading(text);
    if (chapter.text) singles.push([name, add({ ...withOriginal(chapter), title: chapter.title || name })]);
  }
  // 檔名都有不同的編號時，檔名比標題可靠：標題的「第 1 話」前面可能還有序章
  const numbers = singles.map(([name]) => Number(name.normalize("NFKC").match(/\d+/)?.[0] ?? 0));
  if (singles.length === chapters.length && new Set(numbers).size === singles.length && !numbers.includes(0)) {
    singles.forEach(([, chapter], i) => { chapter.number = numbers[i]; });
  }
  const notes = [];
  if (before) notes.push(t("第一個標題之前有 {0} 個字沒有放進任何一話：「{1}…」", before.length, before.slice(0, 40).replace(/\s+/g, " ")));
  if (empty) notes.push(t("略過 {0} 個沒有內文的標題，例如目錄。", empty));
  return { chapters, notes };
}

// 從一話譯文的開頭猜標題和話數，讓使用者確認
export function guessHeading(text) {
  const lines = text.trim().split("\n");
  const line = text.slice(0, text.length - text.trimStart().length).split("\n").length - 1;
  const heading = readHeading(lines[0]);
  const title = cleanTitle(lines[0]);
  const isTitle = heading || PLAIN_NUMBER.test(title.normalize("NFKC"))
    || (title.length <= 40 && !/^[「『（]/.test(title) && lines[1]?.trim() === "");
  if (!isTitle) return { number: null, title: "", text };
  return { number: heading?.number ?? headingNumber(title), title, line, text: lines.slice(1).join("\n").trim() };
}
