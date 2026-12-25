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
    isOpen = false;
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
for (const place of document.querySelectorAll(".ios-steps")) place.append($("ios-steps").content.cloneNode(true));

// 這台裝置要怎麼安裝。Android 和電腦的瀏覽器準備好之後才會給安裝按鈕，在那之前先說明選單在哪裡
function howToInstall() {
  if (isApp) return "";
  if (installEvent) return "button";
  if (isIos) return "ios";
  if (isMac && isSafari) return "mac";
  if (isTouch) return "android";
  return /Chrom/.test(navigator.userAgent) ? "desktop" : "";
}

function showHow() {
  $("download-install").hidden = !installEvent;
  for (const node of $("install").querySelectorAll("[data-how]")) node.hidden = node.dataset.how !== howToInstall();
}

// 打開安裝說明。電腦上附 QR 碼，讓手機掃描
export async function openInstall() {
  showHow();
  $("install-phone").hidden = isTouch && !isApp;
  $("install-close").textContent = isApp ? t("關閉") : t("先不要");
  if (!$("install").open) $("install").showModal();
  if ($("install-phone").hidden || $("install-qr").firstChild) return;
  const { drawCode } = await import("./qr.js");
  $("install-qr").replaceChildren(await drawCode(new URL("./?install", document.baseURI).href));
}

addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installEvent = event;
  showHow();
});
addEventListener("appinstalled", () => $("install").close());
$("install-button").onclick = $("download-install").onclick = async () => {
  await installEvent.prompt();
  installEvent = null; // 每個只能用一次
  showHow();
};
$("install-close").onclick = () => $("install").close();
$("install").onclose = () => localStorage.setItem("install", "later");
$("sync-install").onclick = () => openInstall();

// 「如何下載」的分頁
export async function showDownload() {
  if ($("download-qr").firstChild) return;
  const url = new URL("./", document.baseURI).href;
  $("download-url").href = $("download-url").textContent = url;
  const { drawCode } = await import("./qr.js");
  $("download-qr").replaceChildren(await drawCode(`${url}?install`));
}

// 第一次用瀏覽器打開，或從手機掃 QR 碼進來時，直接說明怎麼安裝
function offerInstall() {
  if (location.hash.startsWith("#receive/")) return; // 正要匯入別人分享的小說
  const isAsked = new URLSearchParams(location.search).has("install");
  if (isAsked) history.replaceState(null, "", location.pathname + location.hash);
  if (howToInstall() && (isAsked || localStorage.getItem("install") !== "later")) openInstall();
}

// 從 iPhone 主畫面打開時，外面的網頁會蓋在 App 上，關掉就要重新找。改用 Safari 打開，那一頁才會留著
if (isIos && navigator.standalone) {
  addEventListener("click", (event) => {
    if (event.defaultPrevented) return; // 已經選了不要離開
    const link = event.target.closest?.("a[target=_blank]");
    if (!link || link.origin === location.origin || link.protocol !== "https:") return;
    event.preventDefault();
    location.href = `x-safari-${link.href}`;
  });
}

// 離線使用和更新

// 剛打開或剛切回來、還沒操作時，直接換成新版；之後才下載好的，改成顯示按鈕，不打斷閱讀和翻譯
const FRESH = 10_000;
let isOpen = false; // 書庫由這個視窗使用
let isTranslating = false;
let isReturning = false; // 切回來的，畫面上可能有填到一半的內容
let freshUntil = performance.now() + FRESH;
for (const name of ["pointerdown", "keydown", "wheel"]) addEventListener(name, () => { freshUntil = 0; }, { passive: true, capture: true });

const canUpdateNow = () => isOpen && !isTranslating && !document.hidden && performance.now() < freshUntil
  && !document.querySelector("dialog[open]") && (!isReturning || !$("view-read").hidden);

async function startOffline(opened) {
  if (!("serviceWorker" in navigator)) return;
  const registration = await navigator.serviceWorker.register("sw.js");
  const offer = () => {
    if (!registration.waiting || !navigator.serviceWorker.controller) return; // 第一次安裝不算更新
    if (canUpdateNow()) return registration.waiting.postMessage("update");
    $("update").hidden = false;
    $("update-button").onclick = () => registration.waiting.postMessage("update");
  };
  opened.then(offer);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) return;
    isReturning = true;
    freshUntil = performance.now() + FRESH;
    offer();
    registration.update().catch(() => {}); // 手機常常只是切回來，不會重新打開，所以要自己檢查。沒有網路時略過
  });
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
  isTranslating = wanted;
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
  let finish;
  startOffline(new Promise((resolve) => { finish = resolve; })).catch(() => {}); // 不能離線使用時，其他功能不受影響
  // 重新整理時，前一個頁面可能還沒放開，所以等一下
  if (!await lock({ signal: AbortSignal.timeout(1500) })) await takeOver();
  await open();
  // 請瀏覽器在空間不足時不要清掉書庫。Firefox 會詢問使用者
  await navigator.storage?.persist?.();
  offerInstall();
  isOpen = true;
  finish();
}
