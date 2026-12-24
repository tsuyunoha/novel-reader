// 讀取 umd 電子書。檔案由兩種區塊組成，數字都是小端序：
//   0x23 編號(1) ??(2) 長度(1)       內容：書名、作者，或指到資料區塊的編號
//   0x24 編號(4) 長度(4)             資料：章節位置、章節標題，和用 zlib 壓縮的 UTF-16LE 內文
import { unzlibSync } from "../vendor/fflate.js";

const TYPE = 0x01;
const TITLE = 0x02;
const LENGTH = 0x0b;
const TEXTS = 0x81;
const OFFSETS = 0x83;
const TITLES = 0x84;
const COMIC = 2;

export const isUmd = (bytes) => bytes[0] === 0x89 && bytes[1] === 0x9b && bytes[2] === 0x9a && bytes[3] === 0xde;

const decode = (bytes) => new TextDecoder("utf-16le").decode(bytes).replaceAll("\0", "");
const number = (bytes, at = 0) => new DataView(bytes.buffer, bytes.byteOffset).getUint32(at, true);
const numbers = (bytes) => Array.from({ length: Math.floor((bytes?.length ?? 0) / 4) }, (_, i) => number(bytes, i * 4));

function inflate(bytes) {
  try {
    return unzlibSync(bytes);
  } catch {
    return bytes; // 少數檔案的內文沒有壓縮
  }
}

function readBlocks(bytes) {
  const fields = new Map();
  const data = new Map();
  for (let at = 4; at + 5 <= bytes.length;) {
    const isField = bytes[at] === 0x23;
    if (!isField && (bytes[at] !== 0x24 || at + 9 > bytes.length)) break;
    const head = isField ? 5 : 9;
    const length = isField ? bytes[at + 4] : number(bytes, at + 5);
    if (length < head || at + length > bytes.length) break;
    const content = bytes.subarray(at + head, at + length);
    if (isField) fields.set(bytes[at + 1], content);
    else data.set(number(bytes, at + 1), content);
    at += length;
  }
  return { fields, data };
}

function readTitles(bytes) {
  const titles = [];
  for (let at = 0; at < (bytes?.length ?? 0); at += 1 + bytes[at]) titles.push(decode(bytes.subarray(at + 1, at + 1 + bytes[at])).trim());
  return titles;
}

// 回傳 {title, chapters, before}，讀不出內文時回傳 null
export function readUmd(bytes) {
  const { fields, data } = readBlocks(bytes);
  if (fields.get(TYPE)?.[0] === COMIC) return null;
  const pointed = (id) => (fields.get(id)?.length >= 4 ? data.get(number(fields.get(id))) : undefined);

  // 內文照區塊在檔案裡的順序接起來，清單只說明哪些區塊是內文
  const listed = new Set(numbers(pointed(TEXTS)));
  const blocks = [...data].filter(([id]) => listed.has(id)).map(([, content]) => inflate(content));
  let content = new Uint8Array(blocks.reduce((sum, block) => sum + block.length, 0));
  blocks.reduce((at, block) => {
    content.set(block, at);
    return at + block.length;
  }, 0);
  if (fields.get(LENGTH)?.length >= 4 && number(fields.get(LENGTH))) content = content.subarray(0, number(fields.get(LENGTH)));
  if (!content.length) return null;

  const read = (from, to) => decode(content.subarray(from, to)).replace(/\r\n?|[\u2028\u2029]/g, "\n");
  const offsets = numbers(pointed(OFFSETS));
  const titles = readTitles(pointed(TITLES));
  const isValid = titles.length > 1 && titles.length === offsets.length && offsets.every((offset, i) => offset <= content.length && offset >= (offsets[i - 1] ?? 0));
  return {
    title: decode(fields.get(TITLE) ?? new Uint8Array()).trim(),
    chapters: isValid ? titles.map((title, i) => ({ title, text: read(offsets[i], offsets[i + 1]) })) : [],
    before: isValid ? read(0, offsets[0]) : read(0),
  };
}
