// 顯示 QR 碼讓別人掃描，以及掃描後下載並打開匯入的畫面
import { api } from "./api.js";
import { isApp, isIos, isTouch } from "./device.js";
import { $ } from "./dom.js";
import { t } from "./i18n.js";
import { drawCode } from "./qr.js";
import { scan } from "./scan.js";
import { isSyncing } from "./sync.js";

const WARMUP = 1000; // 剛開始的資料只是先放進網路的緩衝區，不算進速度
const STEADY = 1500; // 再量多久之後，才顯示預估時間
const MEGABYTE = 1_000_000;
const MARK = "#receive/"; // 網址裡的這個記號後面是下載的位置
const RENEW = 4 * 60_000; // 下載網址幾分鐘就失效，視窗開著時要換新

// 進度條和預估的剩餘時間。word 是 (已經完成幾 MB, 全部幾 MB) 變成的說明。回傳的函式在有進度時呼叫，單位是位元組
function trackProgress(word) {
  const start = performance.now();
  let base = null;
  return (done, total) => {
    const now = performance.now();
    if (!base && now - start > WARMUP) base = { now, done };
    const passed = base ? now - base.now : 0;
    const seconds = Math.ceil((passed / (done - base?.done)) * (total - done) / 1000);
    const all = Math.max(1, Math.round(total / MEGABYTE));
    const parts = [word(Math.min(Math.round(done / MEGABYTE), all), all)];
    if (done < total && done > base?.done && passed > STEADY) parts.push(seconds < 60 ? t("大約還要 {0} 秒", seconds) : t("大約還要 {0} 分鐘", Math.ceil(seconds / 60)));
    showStatus(parts.join(" · "), total ? done / total : null);
    if (total && done >= total) showStatus(t("快好了，正在處理…"));
  };
}

// value 是 0 到 1；不知道進度時是 null，進度條會來回移動
function showStatus(text, value = null) {
  $("share-status").textContent = text;
  if (value === null) $("share-bar").removeAttribute("value");
  else $("share-bar").value = value;
}

function showWaiting(isWaiting) {
  $("share-wait").hidden = !isWaiting;
  $("share-code").hidden = isWaiting;
}

export const readLink = (text) => text?.split(MARK)[1] || null;

// create() 回傳 {content} 是要分享的 zip
export async function showShare(title, create) {
  if (!isSyncing()) throw new Error(t("用 QR 碼分享要先綁定 GitHub 帳號，檔案才有地方暫放。"));
  const dialog = $("share-dialog");
  $("share-title").textContent = title;
  showWaiting(true);
  $("share-bar").hidden = false;
  showStatus(t("正在準備檔案…"));
  let isOpen = true;
  let timer;
  dialog.onclose = () => {
    isOpen = false;
    clearInterval(timer);
    $("share-qr").replaceChildren(); // 關掉後不要留著
  };
  $("share-close").onclick = () => dialog.close();
  dialog.showModal();
  await new Promise((resolve) => setTimeout(resolve, 50)); // 打包時畫面會停住，先讓說明顯示出來
  try {
    const { content } = await create();
    if (!isOpen) return;
    const show = trackProgress((done, total) => t("正在上傳 {0}/{1} MB，請先不要關閉", done, total));
    const shared = await api.uploadShare(content, (done, total) => { if (isOpen) show(done, total); });
    const draw = async () => {
      const code = await drawCode(new URL(`./${MARK}${await api.linkShare(shared)}`, document.baseURI).href, "L");
      if (isOpen) $("share-qr").replaceChildren(code);
    };
    await draw();
    if (!isOpen) return;
    showWaiting(false);
    timer = setInterval(() => draw().catch(() => {
      if (!isOpen) return;
      showWaiting(true);
      $("share-bar").hidden = true;
      showStatus(t("QR 碼已經過期，請關閉後重新打開。"));
    }), RENEW);
  } catch (error) {
    const wasOpen = isOpen;
    dialog.close();
    if (wasOpen) throw error;
  }
}

// 下載時顯示進度，關閉視窗就中斷
async function download(path) {
  const dialog = $("share-dialog");
  const controller = new AbortController();
  $("share-title").textContent = t("正在下載分享的小說…");
  showWaiting(true);
  $("share-bar").hidden = false;
  showStatus(t("正在連接…"));
  dialog.onclose = () => controller.abort();
  $("share-close").onclick = () => dialog.close();
  dialog.showModal();
  try {
    return await api.downloadShare(path, {
      signal: controller.signal,
      confirmLarge: (size) => !isTouch || confirm(t("要下載 {0} MB，可能會用掉行動網路的流量。現在下載嗎？", size)),
      onProgress: trackProgress((done, total) => `${done}/${total} MB`),
    });
  } finally {
    dialog.close();
  }
}

// openFiles 打開檔案並顯示要匯入哪些小說
export function startShare({ guard, go, openFiles }) {
  const receive = async (path) => {
    // iPhone 的瀏覽器和主畫面的 App 書庫是分開的
    if (isIos && !isApp && !confirm(t("已經安裝 App 的話，請按「取消」，改從主畫面打開 App，到「匯入小說」按「掃描 QR 碼匯入」，小說才會存進 App。要直接存在這個瀏覽器嗎？"))) return;
    await go("#import");
    const content = await download(path);
    if (content) await openFiles([new File([content], t("掃描 QR 碼收到的小說"))]);
  };
  $("import-scan").onclick = guard(async () => {
    const path = await scan(readLink);
    if (path) await receive(path);
  });
  // 用手機的相機掃描時，會直接打開帶著記號的網址
  return guard(async () => {
    const path = location.hash.startsWith(MARK) && readLink(location.hash);
    if (!path) return;
    history.replaceState(null, "", "#import"); // 重新整理時不要再下載一次
    await receive(path);
  });
}
