// 把網頁格式的內容（epub、mobi、html）變成文字，並照目錄切成一章一章
const SKIPPED = new Set(["head", "script", "style", "title", "rt", "rp", "nav", "svg", "template"]);
const BLOCKS = new Set(["address", "article", "aside", "blockquote", "body", "center", "dd", "div", "dl", "dt", "figure", "footer", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "li", "main", "ol", "p", "pre", "section", "table", "tr", "ul"]);

export function parseMarkup(text, isXml = false) {
  const type = isXml || /^\s*<\?xml/.test(text) ? "application/xhtml+xml" : "text/html";
  const doc = new DOMParser().parseFromString(text, type);
  return doc.getElementsByTagName("parsererror").length ? new DOMParser().parseFromString(text, "text/html") : doc;
}

const bodyOf = (doc) => doc.getElementsByTagNameNS("*", "body")[0] ?? doc.documentElement;
const plain = (text) => text.replace(/\s+/g, " ").trim();
export const labelOf = (node) => plain(node?.textContent ?? "");

// 依文件的順序列出 {title}（目錄的標題指到這裡）和 {line}（一行文字）
function readParts(doc, marks) {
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
// 回傳 {chapters: [{title, text}], before}；沒有目錄可用時 chapters 是空的，內容全部在 before
export function splitDocuments(docs, toc) {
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
  for (const { title, line } of docs.flatMap((doc) => readParts(doc, marks))) {
    if (title) chapters.push({ title, lines: [] });
    else (chapters.at(-1)?.lines ?? before).push(line);
  }
  return {
    chapters: chapters.length < 2 ? [] : chapters.map(({ title, lines }) => ({ title, text: lines.join("\n") })),
    before: chapters.length < 2 ? [...before, ...chapters.flatMap(({ title, lines }) => [title, ...lines])].join("\n") : before.join("\n"),
  };
}
