// 讀取剪貼簿，把從小說網頁複製的內容整理成純文字。注音（ruby）會變成「漢字《讀音》」。
import { t } from "./i18n.js";
import { readVolume } from "./split.js";

function toText(element) {
  const copy = element.cloneNode(true);
  copy.querySelectorAll("rp, script, style").forEach((node) => node.remove());
  copy.querySelectorAll("rt").forEach((node) => node.replaceWith(`《${node.textContent}》`));
  copy.querySelectorAll("br").forEach((node) => node.replaceWith("\n"));
  const paragraphs = copy.querySelectorAll("p");
  if (!paragraphs.length) return copy.textContent.trim();
  return [...paragraphs].map((node) => node.textContent.replace(/\n+/g, "\n").replace(/^\n|\n$/g, "")).join("\n").trim();
}

// 手機的瀏覽器複製網頁時，可能會拿掉分辨各區塊的標記。這時依文字的順序判斷：
// 「1/677」這一行的下一行是標題，之後到「前へ」「目次」「次へ」之前是內文
function readPlainPage(text) {
  const lines = text.split(/\r?\n/);
  const at = lines.findIndex((line) => /^\d+\s*\/\s*\d+$/.test(line.trim()));
  const title = lines.findIndex((line, i) => at >= 0 && i > at && line.trim());
  if (title < 0) return null;
  const end = lines.findIndex((line, i) => i > title && /^[<＜«\s]*(?:前へ|目次|次へ)/.test(line));
  const body = lines.slice(title + 1, end < 0 ? undefined : end).join("\n").trim();
  return body ? { number: lines[at].trim().match(/^\d+/)[0], title: lines[title].trim(), text: body } : null;
}

// 找出這一頁是哪部小說的第幾話。看不出話數時，網址只有小說編號。
function findUrl(page, plain) {
  const links = [...page.querySelectorAll("a[href]")].map((link) => link.getAttribute("href"));
  const match = (pattern) => links.map((link) => link.match(pattern)?.[1]).find(Boolean);
  // 「小説情報」和前後話的連結一定屬於這部小說；其他連結可能是推薦作品
  const ncode = match(/ncode\.syosetu\.com\/novelview\/infotop\/ncode\/(n\d+[a-z]+)/i)
    ?? match(/ncode\.syosetu\.com\/(n\d+[a-z]+)\/\d+/i);
  if (!ncode) return "";
  const number = page.querySelector(".p-novel__number")?.textContent.match(/(\d+)\s*\/\s*\d+/)?.[1] ?? plain?.number;
  return `https://ncode.syosetu.com/${ncode.toLowerCase()}/${number ? `${number}/` : ""}`;
}

// 目錄頁的每一話，回傳 {ncode, episodes: {話數: 標題}}；不是目錄頁時回傳 null
function readToc(page) {
  const books = new Map();
  for (const link of page.querySelectorAll("a[href]")) {
    const [, ncode, no] = link.getAttribute("href").match(/ncode\.syosetu\.com\/(n\d+[a-z]+)\/(\d+)\/?$/i) ?? [];
    const title = link.textContent.trim();
    if (!no || !title) continue;
    const id = ncode.toLowerCase();
    if (!books.has(id)) books.set(id, { ncode: id, episodes: {}, sure: false });
    books.get(id).episodes[no] = title;
    books.get(id).sure ||= link.classList.contains("p-eplist__subtitle");
  }
  // 其他頁面也可能有一兩個章節連結，所以沒有目錄的標記時，要有三話以上才算
  return [...books.values()].find((book) => book.sure || Object.keys(book.episodes).length >= 3) ?? null;
}

// 其他網站的目錄頁：網址格式相同的一串連結，最多的那一組就是各話。
// 回傳依順序排好的 [{title, group}]，group 是分卷的標題，沒有分卷時是空字串。看不出來時是空的
function readContents(page) {
  const groups = new Map();
  for (const link of page.querySelectorAll("a[href]")) {
    const href = link.getAttribute("href");
    const title = link.textContent.replace(/\s+/g, " ").trim();
    if (!title || !/\d/.test(href)) continue;
    const shape = href.replace(/[?#].*$/, "").replace(/\d+/g, "0");
    if (!groups.has(shape)) groups.set(shape, new Map());
    if (!groups.get(shape).has(href)) groups.get(shape).set(href, { link, title });
  }
  const [links] = [...groups.values()].sort((a, b) => b.size - a.size);
  return links?.size >= 3 ? addVolumes(page, [...links.values()]) : [];
}

// 找出每一話上面的分卷標題，例如「第十五卷」「EX 短篇集」。短篇集沒有寫卷數，但和「第十五卷」用的是同一種格子
function addVolumes(page, links) {
  const chapters = new Map(links.map((item) => [item.link, item]));
  const isChapter = (node) => chapters.has(node.closest("a"));
  const found = []; // 依網頁的順序：各話，以及不是章節連結的文字
  const walker = page.createTreeWalker(page.body, NodeFilter.SHOW_TEXT);
  let last = null;
  while (walker.nextNode()) {
    const { textContent, parentElement: parent } = walker.currentNode;
    if (!textContent.trim() || parent.closest("script, style")) continue;
    if (isChapter(parent)) {
      const item = chapters.get(parent.closest("a"));
      if (found.at(-1) !== item) found.push(item);
      continue;
    }
    let box = parent.closest("td, th, li, dt, dd, h1, h2, h3, h4, h5, h6, p, div") ?? parent;
    if ([...box.querySelectorAll("a")].some(isChapter)) box = parent;
    if (box === last || [...box.querySelectorAll("a")].some(isChapter)) continue;
    last = box;
    found.push({ heading: box.textContent.replace(/\s+/g, " ").trim(), look: `${box.tagName}/${box.className}/${box.getAttribute("colspan") ?? ""}` });
  }
  const looks = new Set(found.filter(({ heading }) => heading && readVolume(heading)).map(({ look }) => look));
  let group = "";
  return found.flatMap(({ heading, look, title }) => {
    if (title !== undefined) return [{ title, group }];
    if (looks.has(look) && heading.length <= 60) group = heading;
    return [];
  });
}

// 從剪貼簿的內容取出 {url, title, text, toc, contents}。看不出來的欄位是空字串，toc 只有「小説家になろう」的目錄頁才有，contents 是其他網站的目錄。
export function readClipboard(clipboard) {
  const page = new DOMParser().parseFromString(clipboard.getData("text/html"), "text/html");
  const sections = [...page.querySelectorAll(".p-novel__text")];
  if (!sections.length) {
    const plain = readPlainPage(clipboard.getData("text/plain"));
    const url = plain ? findUrl(page, plain) : "";
    if (url) return { url, title: plain.title, text: plain.text, toc: null };
    const text = page.querySelector("ruby") ? toText(page.body) : clipboard.getData("text/plain");
    return { url: "", title: "", text, toc: readToc(page), contents: readContents(page) };
  }
  const text = sections.map((section) => {
    const name = section.classList.contains("p-novel__text--preface") ? "【前書き】"
      : section.classList.contains("p-novel__text--afterword") ? "【後書き】" : "【本文】";
    return sections.length > 1 ? `${name}\n${toText(section)}` : toText(section);
  }).join("\n");
  return { url: findUrl(page), title: page.querySelector(".p-novel__title")?.textContent.trim() ?? "", text, toc: null };
}

// 沒有鍵盤時，用「貼上」按鈕讀取剪貼簿，整理成和貼上事件相同的樣子
async function openClipboard() {
  const data = {};
  try {
    for (const item of await navigator.clipboard.read()) {
      for (const type of item.types) if (type.startsWith("text/")) data[type] = await (await item.getType(type)).text();
    }
  } catch {
    throw new Error(t("沒有讀到剪貼簿。請再按一次「貼上」，並允許貼上。"));
  }
  return { getData: (type) => data[type] ?? "" };
}

// 按快速鍵貼上，或按「貼上」按鈕時，呼叫 onPaste。傳入的是剪貼簿，用按鈕時要等它讀完
export function watchPaste(onPaste) {
  document.addEventListener("paste", (event) => {
    // 在輸入框裡是一般貼上；但剛填完新書名就貼上整章時，不該把整章塞進單行的欄位
    const isChapter = event.clipboardData.getData("text/plain").trim().includes("\n");
    if (event.target.closest("input, textarea") && !(event.target.closest("#new-book, #add-new, #toc-url") && isChapter)) return;
    event.preventDefault();
    onPaste(event.clipboardData);
  });
  for (const button of document.querySelectorAll(".paste-button")) button.onclick = () => onPaste(openClipboard());
}
