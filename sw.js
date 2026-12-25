// 把程式存在裝置上，沒有網路時也能打開。書庫存在 IndexedDB，和這裡無關。
// VERSION 和 FILES 由 build.py 填入，任何檔案有改變時 VERSION 就會不同
const VERSION = "961a5284a11b";
const FILES = [
  "./",
  "css/device.css",
  "css/fonts.css",
  "css/layout.css",
  "css/preferences.css",
  "css/reader.css",
  "css/themes.css",
  "fonts/names.svg",
  "fonts/noto-serif-tc.woff2",
  "icons/180.png",
  "icons/192.png",
  "icons/512.png",
  "icons/add.svg",
  "icons/icon.svg",
  "icons/maskable.png",
  "icons/more.svg",
  "icons/share.svg",
  "js/api.js",
  "js/app.js",
  "js/backend/ai.js",
  "js/backend/backup.js",
  "js/backend/documents.js",
  "js/backend/drafts.js",
  "js/backend/ebooks.js",
  "js/backend/epub.js",
  "js/backend/errors.js",
  "js/backend/fonts.js",
  "js/backend/github.js",
  "js/backend/identify.js",
  "js/backend/index.js",
  "js/backend/job.js",
  "js/backend/languages.js",
  "js/backend/library.js",
  "js/backend/merge.js",
  "js/backend/names.js",
  "js/backend/net.js",
  "js/backend/paste.js",
  "js/backend/pictures.js",
  "js/backend/source.js",
  "js/backend/store.js",
  "js/backend/sync.js",
  "js/backend/terms.js",
  "js/backend/text.js",
  "js/backend/translate.js",
  "js/backend/umd.js",
  "js/backend/usage.js",
  "js/backup.js",
  "js/batch.js",
  "js/bilingual.js",
  "js/boot.js",
  "js/decode.js",
  "js/detect.js",
  "js/device.js",
  "js/dom.js",
  "js/drafts.js",
  "js/files.js",
  "js/glossary.js",
  "js/i18n.js",
  "js/importer.js",
  "js/keys.js",
  "js/lang/en.js",
  "js/lang/ja.js",
  "js/lang/ko.js",
  "js/languages.js",
  "js/links.js",
  "js/main.js",
  "js/numbers.js",
  "js/paste.js",
  "js/pictures.js",
  "js/preferences.js",
  "js/qr.js",
  "js/scan.js",
  "js/split.js",
  "js/swipe.js",
  "js/sync.js",
  "js/toc.js",
  "js/usage.js",
  "js/vendor/fflate.js",
  "js/vendor/jsqr.js",
  "js/vendor/mobi.js",
  "js/vendor/qrcode.js",
  "js/volumes.js",
  "manifest.webmanifest",
];

const PREFIX = "novel-reader-";
const APP = `${PREFIX}app-${VERSION}`;
const FONTS = `${PREFIX}fonts-2`; // 其他字型，選用時才下載。字型檔有改時，數字要加一

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(APP).then((cache) => cache.addAll(FILES.map((path) => new Request(path, { cache: "reload" })))));
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith(PREFIX) && ![APP, FONTS].includes(name)) await caches.delete(name);
    await self.clients.claim();
  })());
});

// 使用者按「更新」時才換成新版，不會在閱讀或翻譯途中突然重新整理
self.addEventListener("message", (event) => {
  if (event.data === "update") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || !request.url.startsWith(self.registration.scope)) return;
  event.respondWith((async () => {
    const saved = await caches.match(request, { ignoreSearch: true });
    if (saved) return saved;
    const response = await fetch(request);
    if (response.ok && request.url.endsWith(".woff2")) await (await caches.open(FONTS)).put(request, response.clone());
    return response;
  })());
});
