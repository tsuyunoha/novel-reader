// 使用者匯入的字型，只存在這台裝置
import { UserError } from "./errors.js";
import { safeName } from "./library.js";
import * as store from "./store.js";

const NAME = /^(.*)(\.(?:ttf|otf|woff2?))$/i;
const SIGNATURES = ["\0\x01\0\0", "true", "OTTO", "wOFF", "wOF2"];

export const listFonts = async () => (await store.listFonts()).sort();

// content 是 ArrayBuffer，回傳存成什麼名稱
export async function saveFont(name, content) {
  const [, stem, suffix] = name.match(NAME) ?? [];
  if (!suffix || !SIGNATURES.includes(String.fromCharCode(...new Uint8Array(content.slice(0, 4))))) {
    throw new UserError("只能匯入 ttf、otf、woff 或 woff2 字型檔。");
  }
  const font = safeName(stem) + suffix.toLowerCase();
  await store.saveFont(font, content);
  return font;
}

export const readFont = store.readFont;
