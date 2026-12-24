// 讀取各種電子書檔。種類看內容決定，不看副檔名。
// 一本書是 {name, title: 書名, chapters: [{title, text}], before: 沒有放進任何一章的文字, pictures: [[檔名, 內容]]}
import { decodeText } from "../decode.js";
import { formatPicture } from "../pictures.js";
import { unzipSync, unzlibSync } from "../vendor/fflate.js";
import { labelOf, parseMarkup, splitDocuments } from "./documents.js";
import { UserError } from "./errors.js";
import { inspect } from "./pictures.js";
import { isUmd, readUmd } from "./umd.js";

const USELESS = /\/$|(?:^|\/)__MACOSX\/|\.(?:ico|mp3|mp4|mid|wav|ogg|class|exe|dll)$/i;
// 確定讀不出小說的檔案
const UNREADABLE = /(?:^|\/)\.[^/]*$|\.(?:jpe?g|png|gif|webp|bmp|svg|json|ttf|otf|woff2?|css|js|url|lnk|jad|ini|log|pdf|rar|7z|doc|chm)$/i;

const isZip = (bytes) => bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3 && bytes[3] === 4;
const isMobi = (bytes) => String.fromCharCode(...bytes.subarray(60, 68)) === "BOOKMOBI";

// Windows 重新壓縮的檔案可能用 Big5 或 GBK 記錄檔名，這時 fflate 會把每個位元組當成一個字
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

// 回傳 [[路徑, 內容]]，不是 zip 或已經損壞時回傳 null
export function unzip(bytes) {
  if (!isZip(bytes)) return null;
  try {
    const files = unzipSync(bytes, { filter: ({ name }) => !USELESS.test(name) });
    return Object.entries(files).map(([name, content]) => [fixName(name).replaceAll("\\", "/"), content]);
  } catch {
    return null;
  }
}

const text = (bytes) => (bytes ? decodeText(bytes) ?? "" : "");
const tags = (node, name) => [...node.getElementsByTagNameNS("*", name)];

// epub

function resolve(base, href) {
  const parts = base.split("/").slice(0, -1);
  let path = href;
  try {
    path = decodeURIComponent(href);
  } catch { /* 路徑本身就有 % */ }
  for (const part of path.split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return parts.join("/");
}

async function readEpub(files) {
  const opfPath = tags(parseMarkup(text(files.get("META-INF/container.xml")), true), "rootfile")[0]?.getAttribute("full-path");
  if (!files.has(opfPath)) return null;
  const opf = parseMarkup(text(files.get(opfPath)), true);
  const items = new Map(tags(opf, "item").map((item) => [item.getAttribute("id"), item]));
  const pathOf = (item) => resolve(opfPath, item.getAttribute("href") ?? "");
  const paths = tags(opf, "itemref").map((ref) => items.get(ref.getAttribute("idref"))).filter(Boolean).map(pathOf).filter((path) => files.has(path));
  const docs = paths.map((path) => parseMarkup(text(files.get(path)), true));

  const nav = [...items.values()].find((item) => item.getAttribute("properties")?.split(/\s+/).includes("nav"));
  const ncx = [...items.values()].find((item) => item.getAttribute("media-type") === "application/x-dtbncx+xml");
  const read = (item) => parseMarkup(text(files.get(pathOf(item))), true);
  let links = [];
  if (nav) {
    const lists = tags(read(nav), "nav");
    const list = lists.find((node) => [...node.attributes].some(({ localName, value }) => localName.endsWith("type") && value === "toc")) ?? lists[0];
    links = list ? tags(list, "a").map((link) => ({ title: labelOf(link), href: link.getAttribute("href"), base: pathOf(nav) })) : [];
  }
  if (!links.length && ncx) {
    links = tags(read(ncx), "navPoint").map((point) => ({ title: labelOf(tags(point, "text")[0]), href: tags(point, "content")[0]?.getAttribute("src"), base: pathOf(ncx) }));
  }
  const toc = links.filter(({ href }) => href).map(({ title, href, base }) => {
    const [path, id] = href.split("#");
    const index = paths.indexOf(resolve(base, path));
    return { index, title, element: id && docs[index]?.querySelector(`[id="${CSS.escape(id)}"]`) };
  });
  const getBytes = (node, index) => {
    const href = node.getAttribute("src") ?? node.getAttribute("href") ?? node.getAttributeNS("http://www.w3.org/1999/xlink", "href") ?? node.getAttribute("xlink:href");
    return href && files.get(resolve(paths[index], href.split("#")[0]));
  };
  return { title: labelOf(tags(opf, "title")[0]), ...await splitDocuments(docs, toc, getBytes) };
}

// jar：以前手機用的電子書，內容放在沒有副檔名的檔案裡

// JBookMaker 做的 jar：檔案「0」是目錄，「1」「2」「3」是每一章
function readBookMaker(files) {
  const bytes = files.get("0");
  if (!bytes || !files.has("1")) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  let at = 0;
  const readNumber = () => view.getUint16((at += 2) - 2);
  const readString = () => {
    const length = readNumber();
    if (at + length > bytes.length) throw new RangeError();
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(at, at += length));
  };
  try {
    readString();
    const title = readString();
    const count = readNumber();
    const titles = Array.from({ length: count }, readString);
    if (!count || !files.has(String(count))) return null;
    return { title, chapters: titles.map((name, i) => ({ title: name.trim(), text: text(files.get(String(i + 1))) })), before: "" };
  } catch {
    return null; // 不是這種格式
  }
}

function readJar(files) {
  const known = readBookMaker(files);
  if (known) return known;
  const manifest = text(files.get("META-INF/MANIFEST.MF"));
  const contents = [...files].filter(([path, bytes]) => !path.startsWith("META-INF/") && !UNREADABLE.test(path) && bytes.length > 100)
    .sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true })).map(([, bytes]) => text(bytes)).filter(Boolean);
  return { title: manifest.match(/^MIDlet-Name:\s*(.+)$/m)?.[1].trim() ?? "", chapters: [], before: contents.join("\n") };
}

// mobi、azw、azw3、prc

async function readMobi(bytes, name) {
  const { MOBI } = await import("../vendor/mobi.js");
  const mobi = new MOBI({ unzlib: async (data) => unzlibSync(data) });
  if (new DataView(bytes.buffer, bytes.byteOffset).getUint16(new DataView(bytes.buffer, bytes.byteOffset).getUint32(78) + 12)) {
    throw new UserError(`「${name}」有防拷保護，不能匯入。`);
  }
  const book = await mobi.open(new Blob([bytes]));
  const docs = await Promise.all(book.sections.filter((section) => section.linear !== "no").map((section) => section.createDocument()));
  const sections = book.sections.filter((section) => section.linear !== "no");
  const flat = (items) => (items ?? []).flatMap((item) => [item, ...flat(item.subitems)]);
  const toc = [];
  for (const { label, href } of flat(book.toc)) {
    const found = await book.resolveHref(href);
    const index = found ? sections.indexOf(book.sections[found.index]) : -1;
    if (index < 0) continue;
    const element = found.anchor?.(docs[index]);
    toc.push({ index, title: (label ?? "").trim(), element: element?.nodeType === 1 ? element : null });
  }
  const records = new Map();
  const getBytes = async (node) => {
    const id = node.getAttribute("recindex") ?? parseInt(node.outerHTML.match(/kindle:embed:([\dA-V]+)/i)?.[1] ?? "", 32);
    if (!Number(id)) return null;
    if (!records.has(Number(id))) records.set(Number(id), await mobi.loadResource(Number(id) - 1).then((data) => new Uint8Array(data), () => null));
    return records.get(Number(id));
  };
  return { title: book.metadata?.title ?? "", ...await splitDocuments(docs, toc, getBytes) };
}

// docx、html

async function readDocx(files) {
  const links = tags(parseMarkup(text(files.get("word/_rels/document.xml.rels")) || "<x/>", true), "Relationship");
  const targets = new Map(links.map((link) => [link.getAttribute("Id"), resolve("word/document.xml", link.getAttribute("Target") ?? "")]));
  const lines = [];
  const pictures = new Map();
  for (const line of tags(parseMarkup(text(files.get("word/document.xml")), true), "p")) {
    lines.push(tags(line, "t").map((part) => part.textContent).join(""));
    for (const blip of tags(line, "blip")) {
      const id = [...blip.attributes].find(({ localName }) => localName === "embed")?.value;
      const bytes = files.get(targets.get(id));
      const picture = bytes && await inspect(bytes);
      if (!picture) continue;
      lines.push(formatPicture(picture));
      pictures.set(picture.name, picture.bytes);
    }
  }
  return { title: "", chapters: [], before: lines.join("\n"), pictures: [...pictures] };
}

const isMarkup = (content) => /^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[^]*?-->\s*)?(?:<!doctype html|<html)/i.test(content.slice(0, 2000));

const hasText = (book) => Boolean(book && (book.before.trim() || book.chapters.some((chapter) => chapter.text.trim())));

// 讀取一個檔案，回傳裡面的每一本書。讀不出小說時回傳空的陣列；有防拷保護時丟出錯誤
export async function readBooks(path, bytes, depth = 0) {
  if (USELESS.test(path) || UNREADABLE.test(path)) return [];
  const name = path.split("/").at(-1).replace(/\.[a-z\d]{1,5}$/i, "");
  const entries = unzip(bytes);
  let book = null;
  if (entries) {
    const files = new Map(entries);
    if (files.has("META-INF/container.xml")) book = await readEpub(files);
    else if (files.has("word/document.xml")) book = await readDocx(files);
    else if (files.has("META-INF/MANIFEST.MF")) book = readJar(files);
    else if (depth < 2) return (await Promise.all(entries.map(([inner, content]) => readBooks(inner, content, depth + 1)))).flat();
  } else if (isUmd(bytes)) book = readUmd(bytes);
  else if (isMobi(bytes)) book = await readMobi(bytes, name);
  else {
    const content = text(bytes);
    if (isMarkup(content)) {
      const doc = parseMarkup(content);
      book = { title: doc.title.trim(), ...await splitDocuments([doc], []) };
    } else book = { title: "", chapters: [], before: content.replace(/^\ufeff/, "") };
  }
  return hasText(book) ? [{ pictures: [], ...book, name }] : [];
}
