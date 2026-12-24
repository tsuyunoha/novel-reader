// 自動同步的畫面，以及什麼時候要同步
import { locale, t } from "./i18n.js";
import { api } from "./api.js";
import { watchLibrary } from "./backend/index.js";
import { isTouch } from "./device.js";
import { $ } from "./dom.js";
import { readLastPlace } from "./keys.js";

const EVERY = 60_000; // 打開著的時候，多久檢查一次別台裝置
const AFTER_CHANGE = 3_000; // 修改後等一下再同步，連續修改只同步一次
const SETTLED = 30_000; // 停在同一個地方多久，才把位置記到 GitHub

let connection = null;
let failure = "";
let running = null;
let timer;
let onSynced;

export const isSyncing = () => Boolean(connection);

function show() {
  $("sync-off").hidden = isSyncing();
  $("sync-on").hidden = !isSyncing();
  $("sync-alert").hidden = !isSyncing() || !failure;
  if (!isSyncing()) $("sync-code").hidden = true;
  const time = connection?.time && new Date(connection.time).toLocaleString(locale, { dateStyle: "short", timeStyle: "short" });
  $("sync-status").textContent = running ? t("正在同步…") : failure || (time ? t("已同步，上次確認是 {0}。", time) : t("還沒有同步過。"));
}

async function syncNow(isSettled) {
  const place = readLastPlace();
  let result = { books: [], place: null };
  try {
    result = await api.sync(place, isSettled || Date.now() - (place?.time ?? 0) > SETTLED);
    failure = "";
  } catch (error) {
    // 沒有網路很常見，下次會自動再試，不用提醒
    failure = error.isOffline ? "" : error.message;
    result.books = error.books ?? [];
    if (isSettled === "asked") throw error;
  } finally {
    connection = await api.readSync();
  }
  await onSynced(result);
}

// 同時只同步一次。正在同步時又有新的要求，就在結束後再做一次
let isWaiting = false;
async function sync(isSettled = false) {
  if (!connection) return;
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
    timer = setTimeout(sync, isAgain ? AFTER_CHANGE : EVERY);
  }
}

export async function startSync({ guard, say, toast, onChange }) {
  addEventListener("translated", show);
  onSynced = onChange;
  connection = await api.readSync();
  show();
  $("sync-setup").open = !isTouch;

  const connect = async (token) => {
    say(""); // 清掉上次的錯誤
    toast(t("正在連接…"));
    await api.connectSync(token);
    connection = await api.readSync();
    await sync("asked");
    toast(t("同步完成，之後會自動同步。"));
  };
  $("sync-form").onsubmit = guard(async (event) => {
    event.preventDefault();
    const token = $("sync-token").value;
    await connect(token);
    $("sync-token").value = "";
  });
  $("sync-scan").onclick = () => $("sync-photo").click();
  $("sync-photo").onchange = guard(async () => {
    const [photo] = $("sync-photo").files;
    if (!photo) return;
    const { readKey } = await import("./qr.js");
    const token = await readKey(photo);
    $("sync-photo").value = "";
    if (!token) throw new Error(t("照片裡找不到 QR 碼。請靠近一點，讓 QR 碼佔滿畫面，再拍一次。"));
    await connect(token);
  });
  $("sync-now").onclick = guard(() => sync("asked"));
  $("sync-stop").onclick = guard(async () => {
    if (!confirm(t("要停止同步嗎？這台裝置和 GitHub 上的小說都會留著。"))) return;
    await api.disconnectSync();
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
