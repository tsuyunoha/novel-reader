// 解析章節網址，並用「小説家になろう」官方 API 取得書名和作者。
// 網站規定禁止用 API 以外的自動方式讀取，所以這裡不會抓取章節內文。
import { NetworkError, UserError } from "./errors.js";
import * as library from "./library.js";
import { fetchJsonp } from "./net.js";

const API = "https://api.syosetu.com/novelapi/api/";
const CHAPTER_URL = /^https?:\/\/ncode\.syosetu\.com\/(n\d+[a-z]+)(?:[/?#].*)?$/i;
const SERIAL = 1;
const novels = new Map();

export function parseUrl(url) {
  const match = url.trim().match(CHAPTER_URL);
  if (!match) throw new UserError("網址格式不對，請貼上像 https://ncode.syosetu.com/n1234ab/1/ 的章節網址。");
  return match[1].toLowerCase();
}

export async function fetchNovel(ncode) {
  if (novels.has(ncode)) return novels.get(ncode);
  let result;
  try {
    result = await fetchJsonp(`${API}?${new URLSearchParams({ of: "t-w-nt-ga", ncode })}`);
  } catch (error) {
    if (error instanceof NetworkError) throw Object.assign(new UserError("連不上「小説家になろう」的 API，請稍後再試。"), { isOffline: true });
    throw error;
  }
  if (result.length < 2) throw new UserError(`「小説家になろう」找不到作品 ${ncode}。`);
  const [, novel] = result;
  novels.set(ncode, {
    title: novel.title, author: novel.writer,
    serial: (novel.noveltype ?? novel.novel_type) === SERIAL, total: novel.general_all_no,
  });
  return novels.get(ncode);
}

// 使用者貼過的目錄，加上 API 提供的總話數。API 沒有各話標題，所以目錄要由使用者貼上
export async function readToc(ncode) {
  const episodes = library.hasBook(ncode) ? library.readToc(ncode) : {};
  try {
    const { title, serial, total } = await fetchNovel(ncode);
    return { title, episodes, serial, total };
  } catch (error) {
    if (!(error instanceof UserError)) throw error;
    return { title: "", episodes, serial: true, total: null }; // 沒有網路時仍然可以用已經貼過的目錄
  }
}
