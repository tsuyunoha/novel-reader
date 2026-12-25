// 綁定 GitHub 和自動同步的畫面，以及什麼時候要同步
import { locale, t } from "./i18n.js";
import { api } from "./api.js";
import { watchLibrary } from "./backend/index.js";
import { progress } from "./backend/sync.js";
import { isTouch } from "./device.js";
import { $ } from "./dom.js";
import { readLastPlace } from "./keys.js";
import { scanKey } from "./scan.js";

const EVERY = 15_000; // 看得到畫面的時候，多久檢查一次別台裝置
const EVERY_HIDDEN = 60_000; // 切到別的視窗時
const ASK_AGAIN = 10_000_000; // 選了「先不要」之後，又多了這麼多才再問
const AFTER_CHANGE = 3_000; // 修改後等一下再同步，連續修改只同步一次
const SETTLED = 30_000; // 停在同一個地方多久，才把位置記到 GitHub

let connection = null;
let failure = "";
let running = null;
let timer;
let onSynced;
let onDownloading;
let isPaused = localStorage.getItem("sync-paused") === "yes"; // 使用者按了「解除自動同步」，綁定還在
let pending = 0; // 太大而還沒下載的大小

// 手機和平板可能用行動網路。Android 會告訴網頁是不是 Wi-Fi，iPhone 不會
const networkType = () => navigator.connection?.type ?? "";
const knowsNetwork = () => !["", "unknown"].includes(networkType());
const canDownload = () => !isTouch || ["wifi", "ethernet"].includes(networkType()) || localStorage.getItem("sync-large") === "now";

const toMegabytes = (bytes) => Math.max(1, Math.round(bytes / 1_000_000)).toLocaleString();

function showProgress() {
  $("sync-progress").hidden = !progress;
  if (!progress) return;
  const { isUpload, isPictures, done, total } = progress;
  const text = isUpload
    ? isPictures ? t("正在上傳圖片 {0}/{1}，請先不要關閉", done, total) : t("正在上傳小說 {0}/{1}，請先不要關閉", done, total)
    : isPictures ? t("正在下載圖片 {0}/{1}", done, total) : t("正在下載小說 {0}/{1}", done, total);
  $("sync-progress").textContent = $("sync-status").textContent = text;
}

// 要下載的很大時，問使用者現在下載還是等一下
function askLarge() {
  $("large-title").textContent = t("這次要下載 {0} MB，要現在同步嗎？", toMegabytes(pending));
  $("large-wifi").hidden = !knowsNetwork();
  $("large-unknown").hidden = knowsNetwork();
  if (!$("large-dialog").open) $("large-dialog").showModal();
}

function checkPending(isAsked) {
  if (!pending) {
    if (localStorage.getItem("sync-large") === "now") localStorage.removeItem("sync-large");
    localStorage.removeItem("sync-declined");
    return;
  }
  if (canDownload() || document.hidden || document.querySelector("dialog[open]")) return;
  const isDecided = localStorage.getItem("sync-large") === "wifi" || pending < Number(localStorage.getItem("sync-declined") ?? -ASK_AGAIN) + ASK_AGAIN;
  if (isAsked || !isDecided) askLarge();
}

export const isSyncing = () => Boolean(connection);
export const isBackedUp = () => isSyncing() && !isPaused;

function setPaused(value) {
  isPaused = value;
  if (value) localStorage.setItem("sync-paused", "yes");
  else localStorage.removeItem("sync-paused");
}

function show() {
  $("sync-title").textContent = isSyncing() ? t("已綁定 GitHub（{0}）", connection.repo.split("/")[0]) : t("綁定 GitHub 帳號");
  $("sync-off").hidden = isSyncing();
  $("sync-on").hidden = !isSyncing();
  $("sync-alert").hidden = !isSyncing() || !failure;
  $("sync-pending").hidden = !isBackedUp() || !pending || Boolean(running);
  $("sync-pending").textContent = t("還有 {0} MB 沒有下載，按這裡選擇", toMegabytes(pending));
  if (!isSyncing()) $("sync-code").hidden = true;
  const time = connection?.time && new Date(connection.time).toLocaleString(locale, { dateStyle: "short", timeStyle: "short" });
  const isSynced = Boolean(time) && !running && !failure && !isPaused;
  $("sync-status").hidden = !isSyncing() || (Boolean(failure) && !running);
  $("sync-status").textContent = running ? t("正在同步…") : isPaused ? t("自動同步已關閉") : time ? t("已自動同步：{0}", time) : t("還沒有同步過。");
  $("sync-status").classList.toggle("synced", isSynced); // 時間右邊的綠色勾勾
  $("sync-auto").textContent = isPaused ? t("開啟自動同步") : t("解除自動同步");
  $("sync-auto").classList.toggle("undo", !isPaused);
  $("sync-auto").classList.toggle("primary", isPaused);
  $("sync-failure").hidden = !failure;
  $("sync-failure").textContent = failure;
  showProgress();
}

async function syncNow(isSettled) {
  const place = readLastPlace();
  let result = { books: [], place: null };
  try {
    result = await api.sync(place, isSettled || Date.now() - (place?.time ?? 0) > SETTLED, canDownload());
    pending = result.pending ?? 0;
    failure = "";
  } catch (error) {
    // 沒有網路很常見，下次會自動再試，不用提醒
    failure = error.isOffline ? "" : error.message;
    result.books = error.books ?? [];
    result.place = error.place ?? null;
    if (isSettled === "asked") throw error;
  } finally {
    connection = await api.readSync();
  }
  await onSynced(result);
  if (!failure) checkPending(isSettled === "asked");
}

// 同時只同步一次。正在同步時又有新的要求，就在結束後再做一次
let isWaiting = false;
async function sync(isSettled = false) {
  if (!connection || isPaused) return;
  if (running) {
    isWaiting = true;
    return;
  }
  clearTimeout(timer);
  running = syncNow(isSettled);
  show();
  try {
    await running;
  } finally {
    running = null;
    show();
    const isAgain = isWaiting;
    isWaiting = false;
    timer = setTimeout(sync, isAgain ? AFTER_CHANGE : document.hidden ? EVERY_HIDDEN : EVERY);
  }
}

export async function startSync({ guard, say, toast, onChange, onDownload, onConnect }) {
  onDownloading = onDownload;
  let shownAt = Date.now();
  addEventListener("sync-progress", () => {
    showProgress();
    // 下載很多小說時，已經下載的先出現在書庫
    if (!progress || progress.isUpload || progress.isPictures || Date.now() - shownAt < 3000) return;
    shownAt = Date.now();
    onDownloading();
  });
  const choose = (choice) => guard(async () => {
    $("large-dialog").close();
    if (choice === "later") localStorage.setItem("sync-declined", pending);
    else localStorage.setItem("sync-large", choice);
    show();
    if (choice !== "later") await sync();
  });
  $("large-now").onclick = choose("now");
  $("large-wifi").onclick = choose("wifi");
  $("large-later").onclick = choose("later");
  $("large-dialog").oncancel = () => localStorage.setItem("sync-declined", pending);
  $("sync-pending").onclick = askLarge;
  navigator.connection?.addEventListener?.("change", () => { if (pending && canDownload()) sync(); });
  addEventListener("translated", show);
  onSynced = onChange;
  connection = await api.readSync();
  show();

  const connect = async (token) => {
    say(""); // 清掉上次的錯誤
    toast(t("正在連接…"));
    await api.connectSync(token);
    connection = await api.readSync();
    setPaused(false);
    await sync("asked");
    if (!pending) toast(t("綁定完成，之後會自動同步。"));
  };
  $("sync-form").onsubmit = guard(async (event) => {
    event.preventDefault();
    const token = $("sync-token").value;
    await connect(token);
    $("sync-token").value = "";
  });
  const connectPhone = async (token) => {
    await connect(token);
    if (!pending) await onConnect();
  };
  $("sync-scan").onclick = guard(async () => {
    const { key, isPhoto } = await scanKey();
    if (isPhoto) $("sync-photo").click();
    if (key) await connectPhone(key);
  });
  $("sync-photo").onchange = guard(async () => {
    const [photo] = $("sync-photo").files;
    if (!photo) return;
    const { readKey } = await import("./qr.js");
    const token = await readKey(photo);
    $("sync-photo").value = "";
    if (!token) throw new Error(t("照片裡找不到 QR 碼。請對準電腦上的 QR 碼，再拍一次。"));
    await connectPhone(token);
  });
  $("sync-auto").onclick = guard(async () => {
    say("");
    setPaused(!isPaused);
    failure = "";
    show();
    if (isPaused) toast(t("已解除自動同步，新的修改只會存在這台裝置。"));
    else await sync("asked");
  });
  $("sync-stop").onclick = guard(async () => {
    if (!confirm(t("要解除綁定嗎？雲端和這台裝置上的小說都不會被刪除。"))) return;
    await api.disconnectSync();
    setPaused(false);
    connection = null;
    failure = "";
    show();
  });
  $("sync-share").onclick = guard(async () => {
    const isOpen = !$("sync-code").hidden;
    if (!isOpen) {
      const { drawCode, KEY_PREFIX } = await import("./qr.js");
      $("sync-qr").replaceChildren(await drawCode(KEY_PREFIX + connection.token));
    }
    $("sync-code").hidden = isOpen;
  });

  $("sync-copy").onclick = guard(async () => {
    await navigator.clipboard.writeText(connection.token);
    toast(t("已複製"));
  });

  watchLibrary(() => {
    if (!connection) return;
    clearTimeout(timer);
    timer = setTimeout(sync, AFTER_CHANGE);
  });
  addEventListener("online", () => sync());
  // 切走時馬上存，另一台裝置才能接著讀；回來時馬上看有沒有新的
  document.addEventListener("visibilitychange", () => sync(document.hidden));
  sync().catch(() => {}); // 不等它完成，先顯示已經有的書庫
}
