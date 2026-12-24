// 圖片檔。檔名是內容的 SHA-1（和 git 相同），所以同一張圖只存一份，也看得出內容有沒有損壞
import { listPictures, PICTURE_NAME } from "../pictures.js";
import { blobId } from "./github.js";
import * as library from "./library.js";
import * as store from "./store.js";

const TYPES = { jpg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", bmp: "image/bmp" };

function typeOf(bytes) {
  const head = String.fromCharCode(...bytes.subarray(0, 12));
  if (head.startsWith("\xff\xd8\xff")) return "jpg";
  if (head.startsWith("\x89PNG")) return "png";
  if (head.startsWith("GIF8")) return "gif";
  if (head.startsWith("RIFF") && head.endsWith("WEBP")) return "webp";
  return head.startsWith("BM") ? "bmp" : "";
}

const toBlob = (name, bytes) => new Blob([bytes], { type: TYPES[name.split(".").at(-1)] });

// 回傳 {name, width, height, bytes}；不是可以顯示的圖片時回傳 null
export async function inspect(bytes) {
  const type = typeOf(bytes);
  if (!type) return null;
  const name = `${await blobId(bytes)}.${type}`;
  try {
    const bitmap = await createImageBitmap(toBlob(name, bytes));
    const { width, height } = bitmap;
    bitmap.close();
    return { name, width, height, bytes: bytes.slice() };
  } catch {
    return null; // 圖片損壞
  }
}

// 只存檔名和內容相符的。files 是 [[檔名, 內容]]
export async function save(files) {
  const valid = [];
  for (const [name, bytes] of files) {
    if (PICTURE_NAME.test(name) && !store.hasPicture(name) && name.startsWith(`${await blobId(bytes)}.`)) valid.push([name, bytes.slice()]);
  }
  await store.savePictures(valid);
}

// 還沒有下載到這台裝置時回傳 null
export async function read(name) {
  const bytes = PICTURE_NAME.test(name) && await store.readPicture(name);
  return bytes ? toBlob(name, bytes) : null;
}

export const listUsed = () => new Set(library.listTexts().flatMap(listPictures));

// 刪掉沒有任何章節使用的圖片。只在剛打開時執行，才不會刪到正在匯入的
export async function clean() {
  const used = listUsed();
  await store.removePictures(store.listPictures().filter((name) => !used.has(name)));
}

// 一些章節用到的圖片，回傳 [[檔名, 內容]]
export async function collect(texts) {
  const names = new Set(texts.flatMap(listPictures));
  const files = [];
  for (const name of names) if (store.hasPicture(name)) files.push([name, await store.readPicture(name)]);
  return files;
}
