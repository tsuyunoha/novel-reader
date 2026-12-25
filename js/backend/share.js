// 用 QR 碼分享小說：檔案暫時放在自己的 GitHub 私人倉庫，QR 碼裡只有 GitHub 給的下載網址，過幾分鐘就失效，不含鑰匙。
import { UserError } from "./errors.js";
import * as github from "./github.js";

const HOST = "https://raw.githubusercontent.com/";
const LINK = /^[\w.-]+(?:\/[\w.-]+)+\?token=[\w-]+$/;
const MEGABYTE = 1_000_000;
const LARGEST = 40 * MEGABYTE; // GitHub 能收的大小
const LARGE = 10 * MEGABYTE; // 要下載的超過這個大小時，先問使用者

const toMegabytes = (bytes) => Math.max(1, Math.round(bytes / MEGABYTE));

// 上傳，回傳提交的編號，用來取得下載網址
export async function upload(connection, content) {
  if (content.size > LARGEST) throw new UserError(`檔案有 ${toMegabytes(content.size)} MB，QR 碼最多只能分享 ${toMegabytes(LARGEST)} MB，請改用匯出檔案。`);
  return github.putShared(connection, new Uint8Array(await content.arrayBuffer()));
}

// 每次都是新的網址。回傳去掉網站的部分，QR 碼才不會太密
export async function link(connection, commit) {
  const url = await github.sharedUrl(connection, commit);
  const path = url.slice(HOST.length);
  if (!url.startsWith(HOST) || !LINK.test(path)) throw new Error(`看不懂的下載網址：${url.split("?")[0]}`);
  return path;
}

// 下載別人分享的小說。confirmLarge(大小) 詢問要不要下載，不要時回傳 null
export async function download(path, confirmLarge) {
  if (!LINK.test(path)) throw new UserError("這個 QR 碼不是用來分享小說的。");
  let response;
  try {
    response = await fetch(HOST + path, { cache: "no-store" });
    if (response.ok) {
      const size = Number(response.headers.get("content-length"));
      if (size > LARGE && !confirmLarge(toMegabytes(size))) {
        await response.body.cancel();
        return null;
      }
      return await response.blob();
    }
  } catch {
    throw new UserError("下載失敗，請確認網路後再掃描一次。");
  }
  throw new UserError(response.status < 500 && response.status !== 429 ? "QR 碼已經過期，請對方重新打開一次 QR 碼。" : "下載失敗，請確認網路後再掃描一次。");
}
