// 像 App 一樣使用：安裝到裝置、離線也能打開、更新，以及避免兩個視窗同時修改書庫
import { t } from "./i18n.js";
import { close, open } from "./backend/index.js";
import { isApp, isIos, isMac, isSafari, isTouch } from "./device.js";
import { $ } from "./dom.js";

const LOCK = "novel-reader";
const forever = new Promise(() => {});

// 同時只有一個視窗能使用書庫，才不會互相蓋掉修改。回傳有沒有取得
const lock = (options) => new Promise((resolve) => {
  let isHeld = false;
  navigator.locks.request(LOCK, options, () => {
    isHeld = true;
    resolve(true);
    return forever;
  }).catch(() => {
    if (!isHeld) return resolve(false); // 等不到
    close(); // 被另一個視窗拿走了
    showBusy(() => location.reload());
  });
});

function showBusy(onTake) {
  $("busy-take").onclick = onTake;
  $("busy").oncancel = (event) => event.preventDefault(); // 按 Esc 不能關閉
  $("busy").showModal();
}

const takeOver = () => new Promise((resolve) => {
  showBusy(async () => {
    await lock({ steal: true });
    $("busy").close();
    resolve();
  });
});

// 安裝

let installEvent = null;
addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installEvent = event;
  showInstall();
});
addEventListener("appinstalled", () => { $("install").hidden = true; });

function showInstall() {
  // iPhone 和 Mac 的 Safari 沒有安裝按鈕，要使用者自己從選單加入
  const how = isApp ? "" : installEvent ? "button" : isIos ? "ios" : isMac && isSafari ? "mac" : "";
  $("install").hidden = !how || localStorage.getItem("install") === "later";
  for (const node of $("install").querySelectorAll("[data-how]")) node.hidden = node.dataset.how !== how;
}

$("install-button").onclick = () => installEvent.prompt();
$("install-later").onclick = () => {
  localStorage.setItem("install", "later");
  showInstall();
};

// 離線使用和更新

async function startOffline() {
  if (!("serviceWorker" in navigator)) return;
  const registration = await navigator.serviceWorker.register("sw.js");
  const offer = () => {
    if (!registration.waiting || !navigator.serviceWorker.controller) return; // 第一次安裝不算更新
    $("update").hidden = false;
    $("update-button").onclick = () => registration.waiting.postMessage("update");
  };
  offer();
  registration.addEventListener("updatefound", () => {
    registration.installing.addEventListener("statechange", offer);
  });
  let isReloading = false;
  const hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (hadController && !isReloading) location.reload();
    isReloading = true;
  });
}

// 翻譯時讓螢幕保持開啟，手機才不會中斷連線

let awake = null; // 正在要求或已經取得的 WakeLock
export function keepAwake(wanted) {
  if (!isTouch || !navigator.wakeLock) return;
  if (!wanted) {
    awake?.then((sentinel) => sentinel?.release());
    awake = null;
    return;
  }
  // 省電模式時不允許。切到別的 App 時會自動放開，回來後要重新要求
  awake ??= navigator.wakeLock.request("screen").then((sentinel) => {
    sentinel.addEventListener("release", () => { awake = null; });
    return sentinel;
  }, () => null);
}

// 打開書庫。書庫正在另一個視窗使用時，會等使用者決定
export async function startApp() {
  showInstall();
  startOffline().catch(() => {}); // 不能離線使用時，其他功能不受影響
  // 重新整理時，前一個頁面可能還沒放開，所以等一下
  if (!await lock({ signal: AbortSignal.timeout(1500) })) await takeOver();
  await open();
  // 請瀏覽器在空間不足時不要清掉書庫。Firefox 會詢問使用者
  await navigator.storage?.persist?.();
}
