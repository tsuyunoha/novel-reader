// 小說的來源網址。任何網站都可以，只有「小説家になろう」能用網址查到書名和話數
export const siteUrl = (ncode) => `https://ncode.syosetu.com/${ncode}/`;

export const ncodeOf = (url) => url.match(/^(?:https?:\/\/)?ncode\.syosetu\.com\/(n\d+[a-z]+)(?![^/?#])/i)?.[1].toLowerCase() ?? "";

// 知道規則的網站，把章節頁或簡介頁的網址換成目錄頁：[網站, 網址的路徑, 目錄頁的路徑]
const CONTENTS = [
  [/^(?:ncode|novel18)\.syosetu\.com$/, /^\/(n\d+[a-z]+)(?:\/.*)?$/i, "/$1/"],
  [/^(?:h\.)?syosetu\.org$/, /^\/novel\/(\d+)(?:\/.*)?$/, "/novel/$1/"],
  [/^kakuyomu\.jp$/, /^\/works\/(\d+)\/episodes\/.*$/, "/works/$1"],
  [/^www\.alphapolis\.co\.jp$/, /^\/novel\/(\d+)\/(\d+)\/episode\/.*$/, "/novel/$1/$2"],
  [/^novelup\.plus$/, /^\/story\/(\d+)\/.+$/, "/story/$1"],
  [/^www\.wenku8\.net$/, /^\/novel\/(\d+)\/(\d+)\/\d+\.htm$/, "/novel/$1/$2/index.htm"],
  [/^(?:www|tw)\.linovelib\.com$/, /^\/novel\/(\d+)(?:\.html|\/\w+\.html)$/, "/novel/$1/catalog"],
  [/^(?:www\.)?esjzone\.(?:cc|one)$/, /^\/forum\/(\d+)\/\d+\.html$/, "/detail/$1.html"],
];

// 整理使用者貼上的網址，能判斷時換成目錄頁，其他的照原樣。不是網址時回傳空字串
export function contentsUrl(text) {
  const typed = text.trim();
  if (!typed || /\s/.test(typed)) return "";
  const address = /^[\w-]+(?:\.[\w-]+)+(?:[/?#:]|$)/.test(typed) ? `https://${typed}` : typed;
  if (!/^https?:\/\//i.test(address) || !URL.canParse(address)) return "";
  const { origin, hostname, pathname } = new URL(address);
  const [, pattern, contents] = CONTENTS.find(([host, path]) => host.test(hostname) && path.test(pathname)) ?? [];
  return pattern ? origin + pathname.replace(pattern, contents) : address;
}
