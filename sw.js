// 把程式存在裝置上，沒有網路時也能打開。書庫存在 IndexedDB，和這裡無關。
// VERSION 和 FILES（檔案和內容的 SHA-256 開頭）由 build.py 填入，任何檔案有改變時 VERSION 就會不同
const VERSION = "4b2ac29fd724";
const FILES = {
  "./": "f8dde57fcbc709d2",
  "css/device.css": "4d475902ed3d025a",
  "css/fonts.css": "6ef55a5e3d8ee1c8",
  "css/layout.css": "9514ea7cbc18f4d4",
  "css/preferences.css": "939f2791bb7e93c5",
  "css/reader.css": "e0368509ac549792",
  "css/themes.css": "91e5a26099b478c9",
  "fonts/names.svg": "12f75d6b871ab938",
  "fonts/noto-serif-tc.woff2": "1c4fa3aec45ad106",
  "icons/180.png": "4513144105a09aea",
  "icons/192.png": "6300923962dd2d24",
  "icons/512.png": "0cfa54989e388988",
  "icons/add.svg": "060b85ccbf6f7adf",
  "icons/check.svg": "d90ec2f89b8f3b37",
  "icons/icon.svg": "deeb915ae5139a20",
  "icons/maskable.png": "a1294c892b84ef86",
  "icons/more.svg": "ea827861e1b6dc3c",
  "icons/share.svg": "d7bab480e7271df3",
  "js/api.js": "c139fc9c7799512e",
  "js/app.js": "472730e93d4352f8",
  "js/backend/ai.js": "022f077ebe35719e",
  "js/backend/backup.js": "ce36d6aef6b3f385",
  "js/backend/documents.js": "d43ddfe8a2d50de8",
  "js/backend/drafts.js": "1e05ceea40ed2e74",
  "js/backend/ebooks.js": "0f5e090eb6d39de4",
  "js/backend/epub.js": "17aed04577b1f42f",
  "js/backend/errors.js": "4c5cb8107903f406",
  "js/backend/fonts.js": "14b091fdc312bf9d",
  "js/backend/github.js": "238d59ddb6d8e44c",
  "js/backend/identify.js": "aa25d4b27225ea03",
  "js/backend/index.js": "f086092b558a4dc0",
  "js/backend/job.js": "6df4ee5eb588226d",
  "js/backend/languages.js": "bfa3484220cf0959",
  "js/backend/library.js": "0feb3e724426843d",
  "js/backend/merge.js": "65cf7cf914eb33a6",
  "js/backend/names.js": "73fac72839c89de6",
  "js/backend/net.js": "1d2506dcacb4b377",
  "js/backend/paste.js": "50044870544881e4",
  "js/backend/pictures.js": "dc2ad62e9872c13c",
  "js/backend/share.js": "40a32f2c8f2aa791",
  "js/backend/source.js": "4b7a6625aaa8096f",
  "js/backend/store.js": "564a3badc96e722d",
  "js/backend/sync.js": "db27efc4af2a28a8",
  "js/backend/terms.js": "43d1bacb026edfdb",
  "js/backend/text.js": "9f20deeb320ae514",
  "js/backend/translate.js": "ae018c425c7ba483",
  "js/backend/umd.js": "a02507b0f51133ac",
  "js/backend/usage.js": "3715962afe4bc23c",
  "js/backup.js": "2a6bc840977da91d",
  "js/batch.js": "a858d9207635855d",
  "js/bilingual.js": "2a2d5513e7e7db3f",
  "js/boot.js": "303538727c17b3f4",
  "js/decode.js": "ad57fcda0db4b2d6",
  "js/detect.js": "8264a02e1c9cb9ca",
  "js/device.js": "408497737fa9a062",
  "js/dom.js": "77c5bcbfd70190f8",
  "js/drafts.js": "cbdde90d17e66506",
  "js/files.js": "b219ca14f9d481ac",
  "js/glossary.js": "354ee66ec42e4db8",
  "js/i18n.js": "003cd461555034ff",
  "js/importer.js": "740a0ce6df91109a",
  "js/keys.js": "c9540c3911e4528d",
  "js/lang/en.js": "91ea0d87c5a59045",
  "js/lang/ja.js": "081dbff2b18c3f3d",
  "js/lang/ko.js": "0642fb0f1cd5a08d",
  "js/languages.js": "8e9ea8e0a4803633",
  "js/links.js": "7e0582b4e90ebb82",
  "js/main.js": "e2d35db7062ccb56",
  "js/numbers.js": "12b9c38a8b147933",
  "js/paste.js": "576a66f199faf102",
  "js/pictures.js": "24b46946d5c6234e",
  "js/preferences.js": "c66a2d751e7e04ba",
  "js/qr.js": "0c49f62818cbe2f5",
  "js/scan.js": "0652d00a8bdf88f5",
  "js/share.js": "99ae6ee12bb6c7ae",
  "js/split.js": "682c01b21d97a70f",
  "js/swipe.js": "78fbf423a04f630c",
  "js/sync.js": "0d274de631785f58",
  "js/toc.js": "85080cbbcf741021",
  "js/usage.js": "478c80215533a7da",
  "js/vendor/fflate.js": "4688cd311a5f962f",
  "js/vendor/jsqr.js": "e3f79a3c9a24ed7b",
  "js/vendor/mobi.js": "ad9ee6c3dfa92f8c",
  "js/vendor/qrcode.js": "226103b76505629c",
  "js/volumes.js": "e57cf019497f6a3c",
  "manifest.webmanifest": "070e06ab4d052521",
};

const PREFIX = "novel-reader-";
const APP = `${PREFIX}app-${VERSION}`;
const FONTS = `${PREFIX}fonts-2`; // 其他字型，選用時才下載。字型檔有改時，數字要加一

async function hashOf(response) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", await response.arrayBuffer()));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("").slice(0, 16);
}

// 內容沒變的檔案從裝置上的舊版複製，只下載有變的，更新時才不會每次都重新下載字型
async function save(cache, olds, path, hash) {
  const request = new Request(path, { cache: "reload" });
  for (const old of olds) {
    const saved = await old.match(request);
    if (saved && await hashOf(saved.clone()) === hash) return cache.put(request, saved);
  }
  return cache.add(request);
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const names = (await caches.keys()).filter((name) => name.startsWith(PREFIX));
    const olds = await Promise.all(names.map((name) => caches.open(name)));
    const cache = await caches.open(APP);
    await Promise.all(Object.entries(FILES).map(([path, hash]) => save(cache, olds, path, hash)));
  })());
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
