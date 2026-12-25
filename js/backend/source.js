// 用「小説家になろう」官方 API 取得書名和作者。
// 網站規定禁止用 API 以外的自動方式讀取，所以這裡不會抓取章節內文。
import { NetworkError, UserError } from "./errors.js";
import * as library from "./library.js";
import { fetchJsonp } from "./net.js";

const API = "https://api.syosetu.com/novelapi/api/";
const SERIAL = 1;
const novels = new Map();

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
  const volumes = library.hasBook(ncode) ? library.readVolumes(ncode) : [];
  // 其他網站沒有 API。有分卷的目錄時，以它為準
  if (!ncode.startsWith("n") && volumes.length) {
    return { title: "", episodes: Object.fromEntries(volumes.map(({ no, group, title }) => [no, `${group} ${title}`])), volumes, serial: true, total: null };
  }
  const episodes = library.hasBook(ncode) ? library.readToc(ncode) : {};
  if (!ncode.startsWith("n")) return { title: "", episodes, volumes, serial: true, total: null };
  try {
    const { title, serial, total } = await fetchNovel(ncode);
    return { title, episodes, volumes, serial, total };
  } catch (error) {
    if (!(error instanceof UserError)) throw error;
    return { title: "", episodes, volumes, serial: true, total: null }; // 沒有網路時仍然可以用已經貼過的目錄
  }
}
