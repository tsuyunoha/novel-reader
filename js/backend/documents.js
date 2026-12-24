// 把網頁格式的內容（epub、mobi、html）變成文字和圖片，並照目錄切成一章一章
import { formatPicture, listPictures } from "../pictures.js";
import { inspect } from "./pictures.js";

const SMALL = 64; // 這個尺寸以下、夾在文字裡的圖片是特殊字或裝飾
const SKIPPED = new Set(["head", "script", "style", "title", "rt", "rp", "nav", "template"]);
const BLOCKS = new Set(["address", "article", "aside", "blockquote", "body", "center", "dd", "div", "dl", "dt", "figure", "footer", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "li", "main", "ol", "p", "pre", "section", "table", "tr", "ul"]);

export function parseMarkup(text, isXml = false) {
  const type = isXml || /^\s*<\?xml/.test(text) ? "application/xhtml+xml" : "text/html";
  const doc = new DOMParser().parseFromString(text, type);
  return doc.getElementsByTagName("parsererror").length ? new DOMParser().parseFromString(text, "text/html") : doc;
}

const bodyOf = (doc) => doc.getElementsByTagNameNS("*", "body")[0] ?? doc.documentElement;
const plain = (text) => text.replace(/\s+/g, " ").trim();
export const labelOf = (node) => plain(node?.textContent ?? "");

// 讀取文件裡的圖片，回傳 Map(節點 → {name, width, height, bytes})。getBytes(節點, 第幾份文件) 回傳圖片的內容
async function readImages(docs, getBytes) {
  const images = new Map();
  const known = new Map(); // 同一張圖不用重複檢查
  for (const [i, doc] of docs.entries()) {
    for (const node of doc.querySelectorAll("img, image")) {
      const bytes = await getBytes(node, i);
      if (!bytes?.length) continue;
      if (!known.has(bytes)) known.set(bytes, await inspect(bytes));
      if (known.get(bytes)) images.set(node, known.get(bytes));
    }
  }
  return images;
}

// 依文件的順序列出 {title}（目錄的標題指到這裡）和 {line}（一行文字或一張圖片）
function readParts(doc, marks, images) {
  const parts = [];
  let line = "";
  const flush = () => {
    if (line.trim()) parts.push({ line: line.replace(/[ \t\r\n]+/g, " ").trim() });
    line = "";
  };
  const walk = (node) => {
    if (node.nodeType === 3 || node.nodeType === 4) line += node.data;
    if (node.nodeType !== 1) return;
    const name = node.localName.toLowerCase();
    const titles = marks.get(node);
    if (titles) {
      flush();
      for (const title of titles) parts.push({ title });
    }
    if (SKIPPED.has(name)) return;
    if (name === "svg") {
      for (const image of node.querySelectorAll("image")) walk(image);
      return;
    }
    if (name === "img" || name === "image") {
      const image = images.get(node);
      const alt = node.getAttribute("alt")?.trim() ?? "";
      const isSmall = image && image.width <= SMALL && image.height <= SMALL && node.parentElement?.textContent.trim();
      if (isSmall && [...alt].length === 1) line += alt;
      if (!image || isSmall) return;
      flush();
      parts.push({ line: formatPicture(image) });
      return;
    }
    const isBlock = BLOCKS.has(name) || name === "br";
    if (isBlock) flush();
    if (name === "hr") parts.push({ line: "＊" });
    for (const child of node.childNodes) walk(child);
    if (isBlock) flush();
  };
  walk(bodyOf(doc));
  flush();
  return parts;
}

// docs 是依閱讀順序排好的文件。toc 是 [{index, element, title}]：目錄的標題指到第幾份文件的哪裡，沒有 element 時是文件開頭。
// 回傳 {chapters: [{title, text}], before, pictures: [[檔名, 內容]]}；沒有目錄可用時 chapters 是空的，內容全部在 before
export async function splitDocuments(docs, toc, getBytes = () => null) {
  const images = await readImages(docs, getBytes);
  const marks = new Map();
  const add = (node, title) => marks.set(node, [...(marks.get(node) ?? []), title]);
  for (const { index, element, title } of toc) {
    if (docs[index] && title) add(element ?? bodyOf(docs[index]), title);
  }
  // 沒有目錄時，看網頁的標題
  if (marks.size < 2) {
    marks.clear();
    for (const doc of docs) for (const node of doc.querySelectorAll("h1, h2, h3")) if (labelOf(node)) add(node, labelOf(node));
  }
  const chapters = [];
  const before = [];
  for (const { title, line } of docs.flatMap((doc) => readParts(doc, marks, images))) {
    if (title) chapters.push({ title, lines: [] });
    else (chapters.at(-1)?.lines ?? before).push(line);
  }
  const pictures = [...new Map([...images.values()].map(({ name, bytes }) => [name, bytes]))];
  if (chapters.length < 2) return { chapters: [], before: [...before, ...chapters.flatMap(({ title, lines }) => [title, ...lines])].join("\n"), pictures };
  // 目錄通常從第一章開始，前面的封面和彩頁另外放成一章
  const hasCover = listPictures(before.join("\n")).length > 0;
  if (hasCover) chapters.unshift({ title: "插圖", lines: before });
  return { chapters: chapters.map(({ title, lines }) => ({ title, text: lines.join("\n") })), before: hasCover ? "" : before.join("\n"), pictures };
}
