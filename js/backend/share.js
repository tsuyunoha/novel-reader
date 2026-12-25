// 用 QR 碼分享小說：檔案暫時放在自己的 GitHub 私人倉庫，QR 碼裡只有 GitHub 給的下載網址，過幾分鐘就失效，不含鑰匙。
// 大的檔案分段上傳。每一段各有一個下載用的代碼，全部放進同一個 QR 碼，只要掃一次。
import { UserError } from "./errors.js";
import * as github from "./github.js";

const HOST = "https://raw.githubusercontent.com/";
const LINK = /^((?:[\w.-]+\/)+)[\w.-]+\?token=([\w-]+(?:,[\w-]+)*)(?:&mb=(\d+))?$/;
const MEGABYTE = 1_000_000;
const PART = 25 * MEGABYTE; // 一段的大小
const MOST = 8; // 最多幾段。再多的話 QR 碼太密，手機的記憶體也可能不夠
const LARGE = 10; // 要下載的超過幾 MB 時，先問使用者

const toMegabytes = (bytes) => Math.max(1, Math.round(bytes / MEGABYTE));
const nameOf = (i) => (i ? `share-${i + 1}.zip` : "share.zip");

// 上傳，回傳 {commit, count, size}，用來取得下載網址。onProgress(已經上傳多少, 全部多少)，單位是位元組
export async function upload(connection, content, onProgress) {
  const count = Math.ceil(content.size / PART);
  const size = toMegabytes(content.size);
  if (count > MOST) throw new UserError(`檔案有 ${size} MB，QR 碼最多只能分享 ${toMegabytes(MOST * PART)} MB，請改用匯出檔案。`);
  onProgress(0, content.size);
  await github.readHead(connection); // 剛建立的倉庫是空的，要先有第一個提交
  const files = [];
  for (let i = 0; i < count; i += 1) {
    const bytes = new Uint8Array(await content.slice(i * PART, (i + 1) * PART).arrayBuffer());
    files.push([nameOf(i), await github.putBlob(connection, bytes, (part) => onProgress(i * PART + part * bytes.length, content.size))]);
  }
  return { commit: await github.putShared(connection, files), count, size };
}

// 每次都是新的網址。回傳去掉網站的部分，QR 碼才不會太密
export async function link(connection, { commit, count, size }) {
  const urls = await Promise.all(Array.from({ length: count }, (_, i) => github.sharedUrl(connection, commit, nameOf(i))));
  const tokens = urls.map((url) => new URL(url).searchParams.get("token"));
  const path = `${urls[0].split("?")[0].slice(HOST.length)}?token=${tokens.join(",")}${count > 1 ? `&mb=${size}` : ""}`;
  if (!urls.every((url) => url.startsWith(HOST)) || !LINK.test(path)) throw new Error(`看不懂的下載網址：${urls[0].split("?")[0]}`);
  return path;
}

// 讀取全部的段落，每收到一些就呼叫 onBytes
async function read(response, onBytes) {
  const chunks = [];
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return new Blob(chunks);
    chunks.push(value);
    onBytes(value.length);
  }
}

// 下載別人分享的小說。confirmLarge(幾 MB) 詢問要不要下載，不要時回傳 null；onProgress(已經下載多少, 全部多少)，單位是位元組。signal 中斷時也回傳 null
export async function download(path, { confirmLarge, onProgress, signal }) {
  const [, folder, tokens, megabytes] = path.match(LINK) ?? [];
  if (!folder) throw new UserError("這個 QR 碼不是用來分享小說的。");
  const controller = new AbortController();
  const stop = () => controller.abort();
  signal.addEventListener("abort", stop);
  try {
    // 網址很快就會失效，所以同時開始下載每一段
    const responses = await Promise.all(tokens.split(",").map((token, i) => fetch(`${HOST}${folder}${nameOf(i)}?token=${token}`, { cache: "no-store", signal: controller.signal })));
    const failed = responses.find((response) => !response.ok);
    if (failed) throw new UserError(failed.status < 500 && failed.status !== 429 ? "QR 碼已經過期，請對方重新打開一次 QR 碼。" : "下載失敗，請確認網路後再掃描一次。");
    const count = responses.length;
    const size = Number(megabytes) || toMegabytes(Number(responses[0].headers.get("content-length")));
    if (size > LARGE && !confirmLarge(size)) return null;
    const all = count > 1 ? size * MEGABYTE : Number(responses[0].headers.get("content-length"));
    let bytes = 0;
    const onBytes = (length) => {
      bytes += length;
      onProgress(Math.min(bytes, all), all);
    };
    onBytes(0);
    return new Blob(await Promise.all(responses.map((response) => read(response, onBytes))));
  } catch (error) {
    if (signal.aborted) return null;
    if (error instanceof UserError) throw error;
    throw new UserError("下載失敗，請確認網路後再掃描一次。");
  } finally {
    stop(); // 不要的、失敗的就不要繼續下載
    signal.removeEventListener("abort", stop);
  }
}
