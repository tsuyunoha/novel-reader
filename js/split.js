// 把一大段譯文切成一話一話。每一話是 {number, title, text}，number 是 null 代表標題沒有寫話數。

import { decodeText } from "./decode.js";
import { t } from "./i18n.js";
import { listPictures, readPicture, removePictures } from "./pictures.js";

const DIGITS = { 零: 0, "〇": 0, 一: 1, 二: 2, 兩: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const UNITS = { 十: 10, 百: 100, 千: 1000 };
const NUMBER = "\\d+|[零〇一二兩两三四五六七八九十百千]+";
const EPISODE = new RegExp(`^第\\s*(${NUMBER})\\s*[話话章回節节集]\\s*(.*)$`);
const EPISODE_WITH_GAP = new RegExp(`^第\\s*(?:${NUMBER})\\s*[話话章回節节集](?:$|[\\s:.、\\-—–|])`);
const KOREAN = /^제?\s*(\d+)\s*[화장회편](?:$|[\s:.\-—–])/;
const ENGLISH = /^(?:chapter|episode|ep\.?|chapitre|[ée]pisode|kapitel|folge|cap[ií]tulo|epis[oó]dio|chương|bab|ตอนที่|บทที่)\s*(\d+)(?:$|[\s:.\-—–]+(.*)$)/i; // 英文和其他把話數寫在後面的語言
const SPECIAL = new RegExp(
  `^(?:序章|序幕|楔子|終章|终章|尾聲|尾声|最終[話章回]|番外[篇編编]?|外傳|外传|幕間|間章|閒話|閑話|特別篇|特别篇|後日談|プロローグ|エピローグ|프롤로그|에필로그|외전|prologue|epilogue|prólogo|epílogo|prolog|epilog)\\s*(?:${NUMBER})?(?:$|[\\s:.\\-—–])`, "i");
const VOLUME = new RegExp(`^(?:第\\s*(${NUMBER})\\s*[卷巻]|(?:volume|vol\\.?)\\s*(\\d+)|제?\\s*(\\d+)\\s*권|(\\d+)\\s*巻)(.*)$`, "i");
const PLAIN_NUMBER = /^(\d+)(?:[.、]\s*|\s+)(\S.*)$/;
const SECTIONS = /^#+\s*(作者前言|本文|作者後記)$/;

export function toNumber(text) {
  if (/^\d+$/.test(text)) return Number(text);
  if (!/[十百千]/.test(text)) return Number([...text].map((char) => DIGITS[char]).join(""));
  let total = 0;
  let digit = 0;
  for (const char of text) {
    if (char in UNITS) {
      total += (digit || 1) * UNITS[char];
      digit = 0;
    } else digit = DIGITS[char];
  }
  return total + digit;
}

const cleanTitle = (line) => line.trim().replace(/^#+\s*/, "").replace(/^\*\*(.+)\*\*$/, "$1").replace(/^【(.+)】$/, "$1").trim();

// 這一行是標題時回傳 {number, title}，否則回傳 null。內文提到「第三話」的句子不算標題。
export function readHeading(line) {
  const title = cleanTitle(line);
  const text = title.normalize("NFKC");
  if (!text || text.length > 60) return null;

  const volume = text.match(VOLUME);
  if (volume) {
    const rest = volume[5];
    const name = rest.replace(/^[\s:.、\-—–|]+/, "");
    // 內文也會提到「第二卷的內容」，所以卷數後面沒有隔開時，只接受很短的標題
    const isTitle = !/[。,]$/.test(text) && (!name || name !== rest || /^[「『(【]/.test(name)
      || (text.length <= 20 && !/[。,!?…」』]/.test(text) && !/^[的是在和與与裡里中開开結结出發发]/.test(name)));
    if (!isTitle) return null;
    return { number: name ? readHeading(name)?.number ?? null : null, volume: toNumber(volume.slice(1, 5).find(Boolean)), title };
  }
  const episode = text.match(EPISODE);
  if (episode) {
    const quoted = /^[「『(].*[」』)]$/.test(episode[2]);
    const short = text.length <= 30 && !/[。,!?…」』]/.test(text);
    const isTitle = (EPISODE_WITH_GAP.test(text) && !/[。,]$/.test(text)) || quoted || short;
    return isTitle ? { number: toNumber(episode[1]), title } : null;
  }
  const korean = text.length <= 40 && text.match(KOREAN);
  if (korean) return { number: Number(korean[1]), title };
  const english = text.match(ENGLISH);
  if (english) return /[.,]$/.test(text) ? null : { number: Number(english[1]), title };
  return SPECIAL.test(text) && !/[。,]$/.test(text) ? { number: null, title } : null;
}

// 標題寫的是第幾話；不是標題或沒有寫時回傳 null。也看得懂「12　手紙」「【12】」這種寫法。
export function headingNumber(line) {
  const heading = readHeading(line);
  if (heading) return heading.number;
  const text = cleanTitle(line).normalize("NFKC");
  const match = text.length <= 40 && !/[。!?」]$/.test(text) && text.match(/^[#【[(]?\s*(\d+)\s*(?:$|[\])】話.:、]|\s)/);
  return match ? Number(match[1]) : null;
}

function findHeadings(lines) {
  const found = new Map();
  // 有兩個以上的「## 標題」時，照 Markdown 的標題切，例如這個工具匯出的單一檔案
  const markdown = lines.flatMap((line, i) => (/^##\s+\S/.test(line) && !SECTIONS.test(line.trim()) ? [i] : []));
  if (markdown.length > 1) {
    for (const i of markdown) found.set(i, readHeading(lines[i]) ?? { number: null, title: cleanTitle(lines[i]) });
    return found;
  }
  lines.forEach((line, i) => {
    const heading = readHeading(line);
    if (heading) found.set(i, heading);
  });
  if ([...found.values()].some((heading) => heading.number !== null)) return found;

  // 都沒有「第 N 話」時，再看有沒有「1　標題」「2　標題」這種連續的編號
  const plain = new Map();
  let last = null;
  lines.forEach((line, i) => {
    const title = cleanTitle(line);
    const match = title.normalize("NFKC").match(PLAIN_NUMBER);
    if (!match || title.length > 40 || (last !== null && Number(match[1]) !== last + 1)) return;
    last = Number(match[1]);
    plain.set(i, { number: last, title });
  });
  return plain.size > 1 ? new Map([...found, ...plain].sort((a, b) => a[0] - b[0])) : found;
}

// 回傳 {chapters, before, empty}：切好的章節、第一個標題之前的文字、略過了幾個沒有內文的標題
export function splitChapters(source) {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const headings = [...findHeadings(lines)];
  const body = (from, to) => lines.slice(from, to)
    .map((line) => line.replace(/^#+\s*(作者前言|本文|作者後記)\s*$/, "## $1")).join("\n").trim();
  const all = headings.map(([line, heading], i) => ({ ...heading, line, text: body(line + 1, headings[i + 1]?.[0]) }));
  const { chapters, empty } = joinVolumes(all);
  return { chapters, before: body(0, headings[0]?.[0]), empty };
}

// 只有「第二十一卷」一行、底下接著各話的標題時，底下每一話都屬於那一卷。同時去掉沒有內文的標題
function joinVolumes(all) {
  let volume = null;
  let volumes = 0;
  for (const chapter of all) {
    if (chapter.volume) {
      volume = chapter.text ? null : chapter.volume;
      if (volume) volumes += 1;
    } else if (volume) addVolume(chapter, volume);
  }
  const chapters = all.filter((chapter) => chapter.text);
  return { chapters, empty: all.length - chapters.length - volumes };
}

// 分成一卷一卷的小說：每一卷從「卷數 × 1000 + 1」開始排，之後不管先匯入哪一卷，順序都正確

export const VOLUME_SIZE = 1000;

// 標題開頭的卷數，回傳 {volume, rest: 卷數後面的文字}；沒有寫時回傳 null
export function readVolume(line) {
  const title = line.trim();
  const match = readHeading(title)?.volume ? title.normalize("NFKC").match(VOLUME) : null;
  return match && { volume: toNumber(match.slice(1, 5).find(Boolean)), rest: match[5].trim() };
}

// 這一話是第幾卷的第幾篇，回傳 {volume, index}；不是照卷數排的回傳 null
export function volumePlace({ no, title }) {
  const volume = no > VOLUME_SIZE ? readHeading(title)?.volume : null;
  return volume && Math.floor(no / VOLUME_SIZE) === volume ? { volume, index: no % VOLUME_SIZE } : null;
}

const normalizeTitle = (title) => title.normalize("NFKC").replace(/[\s\p{P}\p{S}]/gu, "").toLowerCase();

// 決定每一話在那一卷的位置，寫在 chapter.place。saved 是要存進的小說已經有的章節 [{no, title}]：
// 標題相同的放在同一個位置，標題不同的不會疊在一起。同一個檔案裡標題相同的（例如兩篇「幕間」）是不同的內容
export function placeVolumes(chapters, saved = []) {
  const titles = new Map(saved.flatMap((chapter) => (volumePlace(chapter) ? [[chapter.no, { title: normalizeTitle(chapter.title), parts: new Set() }]] : [])));
  const counts = new Map();
  for (const chapter of chapters) {
    if (!chapter.volume) continue;
    const title = normalizeTitle(chapter.title);
    const first = chapter.volume * VOLUME_SIZE + 1;
    const fits = (other) => other.title === title && !other.parts.has(chapter.part);
    const same = [...titles].find(([no, other]) => fits(other) && Math.floor(no / VOLUME_SIZE) === chapter.volume);
    let no = same?.[0] ?? first + (counts.get(chapter.volume) ?? 0);
    while (titles.has(no) && !fits(titles.get(no))) no += 1;
    if (!titles.has(no)) titles.set(no, { title, parts: new Set() });
    titles.get(no).parts.add(chapter.part);
    counts.set(chapter.volume, no - first + 1);
    chapter.place = no;
  }
}

// 沒有寫話數的，接在已經存過的後面，才不會和不同的內容疊在一起；標題相同的放在同一個位置。
// 目錄 episodes 裡找得到標題的不用，之後會照目錄排
export function placeUnnumbered(chapters, saved, episodes) {
  const listed = new Set(Object.values(episodes).map(normalizeTitle));
  const known = new Map(saved.map(({ no, title }) => [normalizeTitle(title), no]));
  let last = Math.max(0, ...saved.map(({ no }) => no));
  for (const chapter of chapters) {
    if (!chapter.isUnnumbered) continue;
    const title = normalizeTitle(chapter.title);
    if (listed.has(title)) chapter.place = undefined;
    else if (known.has(title)) {
      chapter.place = known.get(title);
      known.delete(title); // 同一次匯入又有相同的標題時，是不同的內容
    } else chapter.place = last += 1;
  }
}

// 網站的廣告、轉載資訊和裝飾符號，不能當成標題

const SITE = /https?:\/\/|www\.|[a-z0-9-]+\.(?:com|net|org|cc|cn|tw|info|xyz|la|vip|top)(?![a-z])/i;
const SITE_WORDS = /小說|小说|文庫|文库|論壇|论坛|書庫|书库|下載|下载|閱讀|阅读|更新|首發|首发|轉載|转载|novel|book/i;
const CREDIT = /^[[【(「]*(?:(?:台版|臺版|日版|港版|轉自|转自|轉載|转载|圖源|图源|錄入|录入|掃圖|扫图|掃描|扫描|修圖|修图|嵌字|僅供|仅供|輕小說文庫|轻小说文库|輕之國度|轻之国度|天使動漫|天使动漫|真白萌)|(?:來源|来源|校對|校对|潤色|润色|翻譯|翻译|譯者|译者|作者|著者|插畫|插画|插圖|插图|繪師|绘师|出版社?|發售日?|发售日?|製作|制作|整理|書名|书名|ISBN)\s*(?:[:|/]|$))/i;

const symbols = (line) => line.replace(/[\p{L}\p{N}\s]/gu, "").length;

function isAd(line) {
  const text = line.normalize("NFKC").trim();
  if (!text || text.length > 120 || /[。」』]$/.test(text) || readPicture(line)) return false;
  if (SITE.test(text)) return symbols(line) >= 8 || SITE_WORDS.test(text) || text.replace(SITE, "").replace(/[^\p{L}\p{N}]/gu, "").length <= 6;
  return symbols(line) >= 8 && text.length <= 40 && SITE_WORDS.test(text);
}

const isNoise = (line) => {
  const text = line.normalize("NFKC").trim();
  return !/[\p{L}\p{N}]/u.test(text) || readPicture(line) || isAd(line) || (text.length <= 40 && CREDIT.test(text) && !/[。!?]$/.test(text));
};

// 第一行不是廣告或轉載資訊的文字
const firstLine = (lines) => lines.findIndex((line) => !isNoise(line));

const BOOK_AND_VOLUME = new RegExp(`^(.{2,60}?)[\\s:(\\-—–]*(?:第\\s*(${NUMBER})\\s*[卷巻]|(?:volume|vol\\.?)\\s*(\\d+)|(\\d+)\\s*[卷巻권])(?:$|[\\s:).\\-—–].*$)`, "i");

// 書名和第幾卷，從內容最前面（第一個標題之前）找。id 是這個 App 匯出的檔案寫的作品編號
export function describeText(text) {
  const lines = text.slice(0, 20_000).split(/\r\n?|\n/);
  const found = { id: text.slice(0, 2000).match(/^- 作品編號：(\S+)/m)?.[1] ?? "", title: "", volume: null };
  if (found.id) return { ...found, title: lines[0].replace(/^\ufeff?#\s*/, "").trim() };
  let count = 0;
  for (const line of lines) {
    const name = cleanTitle(line).normalize("NFKC");
    const labelled = name.match(/^(?:書名|书名|作品名|タイトル|title)\s*:\s*(.+)$/i)?.[1];
    if (!labelled && isNoise(line)) continue;
    if (readHeading(line) || (count += 1) > 12) break;
    if (name.length > 80 || /[。!?…」]$/.test(name)) continue;
    const title = (labelled ?? name.match(/《([^》]+)》/)?.[1] ?? "").trim();
    const volume = (labelled ?? name).match(BOOK_AND_VOLUME);
    if (volume) found.volume ??= toNumber(volume.slice(2).find(Boolean));
    found.title ||= (title && title.match(BOOK_AND_VOLUME)?.[1]) || title || (volume?.[1] ?? "").replace(/^[《「『【]|[》」』】]$/g, "").trim();
  }
  return found;
}

// 檔名是亂碼或編號時沒有參考價值
export const isReadableName = (name) => !/锟|斤拷|[\ufffd\x80-\xff\u2500-\u25ff\uff61-\uff9f]/.test(name) && !/^[\da-f\s_()-]*$/i.test(name) && !/^(?:image|file|download|document|txt|新文字文件|新建文本文档|下載|下载)[\s\d_()-]*$/i.test(name);

// 檔名寫的書名和卷數。內容沒有寫時才使用
export function describeName(name) {
  if (!isReadableName(name)) return { title: "", volume: null };
  const text = name.normalize("NFKC").replace(/^(?:\[[^\]]*\]|【[^】]*】)\s*/, "").replace(/_/g, " ").trim();
  const heading = readHeading(text);
  if (heading) return { title: "", volume: heading.volume ?? null };
  const match = text.match(BOOK_AND_VOLUME) ?? text.match(/^(.*?[^\d\s\-~a-z])\s*(\d{1,2})$/i);
  const title = match ? match[1].trim() : text;
  return { title: title.length > 1 ? title : "", volume: match ? toNumber(match.slice(2).find(Boolean)) : null };
}

// 讀取多個 txt、md 檔，回傳依檔名排好的 [{name, text}]
export async function readFiles(files) {
  const sorted = [...files].sort((a, b) => a.name.localeCompare(b.name, "zh-Hant", { numeric: true }));
  return Promise.all(sorted.map(async (file) => {
    const text = decodeText(new Uint8Array(await file.arrayBuffer()));
    if (text === null) throw new Error(t("看不懂「{0}」的文字編碼，請另存成 UTF-8 再試一次。", file.name));
    return { name: file.name.replace(/\.\w+$/, ""), text };
  }));
}

// 標題前面的書名、轉載資訊，不是小說內文
const isPreface = (text) => {
  const lines = text.split("\n").filter((line) => line.trim());
  return lines.length <= 15 && lines.every((line) => isNoise(line) || (line.trim().length <= 60 && !/[。！？!?…」』]$/.test(line.trim())));
};

// 切開一份內容，回傳 {chapters, before, empty, ads, isSingle}
function parseSource({ name, title = "", text: source, chapters: listed, originals }) {
  if (listed?.length) return parseListed({ name, title, listed, source });
  const exported = source.replace(/\r\n?/g, "\n").match(/^# (.+)\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (exported) {
    const original = exported[2].match(/^- 原文標題：(.*)$/m)?.[1] ?? "";
    return { chapters: [{ number: null, title: exported[1], original, text: exported[3].trim() }], before: "", empty: 0, ads: [], isSingle: true };
  }
  // 附有原文標題的內容要靠第幾行對照，不能刪掉任何一行
  const all = source.replace(/^\ufeff/, "").split(/\r\n?|\n/);
  const ads = originals ? [] : all.filter(isAd);
  const text = ads.length ? all.filter((line) => !isAd(line)).join("\n") : all.join("\n");
  const withOriginal = ({ line, ...chapter }) => ({ ...chapter, original: originals?.get(line) ?? "" });

  const split = splitChapters(text);
  let { chapters, before } = split;
  const isSingle = chapters.length < 2;
  if (isSingle && (!chapters.length || !isPreface(before))) {
    // 開頭的文字也算這一話的內容，避免漏掉
    chapters = [guessHeading(text)].filter((chapter) => chapter.text);
    before = "";
  }
  const [first] = chapters;
  addKnownVolume(chapters, [describeText(text).volume, describeName(title).volume], describeName(name).volume);
  if (isSingle && first && !first.title) {
    first.title = isReadableName(name) ? name : text.split("\n")[Math.max(firstLine(text.split("\n")), 0)].trim().slice(0, 20);
  }
  return { chapters: chapters.map(withOriginal), before, empty: split.empty, ads, isSingle };
}

// 電子書檔已經分好章節
function parseListed({ name, title, listed, source }) {
  const ads = [];
  const all = listed.map((item) => {
    const lines = item.text.split(/\r\n?|\n/);
    ads.push(...lines.filter(isAd));
    const heading = readHeading(item.title);
    // 內文開頭通常會再寫一次標題
    const start = lines.findIndex((line) => line.trim());
    if (start >= 0 && normalizeTitle(lines[start]) === normalizeTitle(item.title)) lines.splice(start, 1);
    const name = cleanTitle(item.title) || lines.find((line) => !isNoise(line))?.trim().slice(0, 20) || "";
    return { ...(heading ?? { number: headingNumber(name), title: name }), text: lines.filter((line) => !isAd(line)).join("\n").trim() };
  });
  const { chapters, empty } = joinVolumes(all.filter((chapter) => chapter.title));
  addKnownVolume(chapters, [describeName(title).volume], describeName(name).volume);
  return { chapters: chapters.map((chapter) => ({ ...chapter, original: "" })), before: source, empty, ads, isSingle: chapters.length < 2 };
}

// 標題沒有寫是哪一卷時，用內容或書名寫的卷數；檔名只在話數從頭開始算時才用
function addKnownVolume(chapters, known, fromName) {
  const [first] = chapters;
  if (!first || chapters.some((chapter) => chapter.volume)) return;
  const isUnnumbered = chapters.length < 2 ? !first.number : first.number === 1 || first.number === null;
  const volume = known.find(Boolean) ?? (isUnnumbered ? fromName : null);
  if (volume) for (const chapter of chapters) addVolume(chapter, volume);
}

function addVolume(chapter, volume) {
  chapter.volume = volume;
  chapter.title = [t("第 {0} 卷", volume), chapter.title].filter(Boolean).join(" ");
}

// 話數在各卷之間一直往下算的（第二卷從第 11 話開始），直接用話數排列，不用分卷
function isContinuous(chapters) {
  const numbered = chapters.filter((chapter) => chapter.volume && chapter.number).sort((a, b) => a.volume - b.volume);
  return new Set(numbered.map((chapter) => chapter.volume)).size > 1 && numbered.every((chapter, i) => !i || chapter.number > numbered[i - 1].number);
}

// 好幾部作品（例如很多篇短篇）要存在一起時，話數會重複或根本沒有寫，不能照話數排
function isCollection(parts) {
  const works = new Map();
  const isRepeated = parts.some(({ work, chapters }) => chapters.some(({ volume, number }) => {
    if (number === null) return false;
    const key = `${volume ?? ""}/${number}`;
    if (!works.has(key)) works.set(key, work);
    return works.get(key) !== work;
  }));
  const unnumbered = parts.filter(({ chapters }) => chapters.every(({ volume, number }) => !volume && number === null));
  return isRepeated || unnumbered.length * 2 >= parts.length;
}

// 照檔案的順序一篇一篇排，標題加上作品的名稱才分得出來
function joinWorks(parts) {
  for (const { work, chapters } of parts) {
    for (const chapter of chapters) {
      const isClear = !work || normalizeTitle(chapter.title).includes(normalizeTitle(work)) || (chapters.length === 1 && !readHeading(chapter.title));
      if (!isClear) chapter.title = `${work} ${chapter.title}`;
      chapter.number = null;
      delete chapter.volume;
    }
  }
}

let lastId = 0;

// 把 [{name, text, originals}] 切成一話一話，回傳 {chapters, notes}。一份內容可以是一話，也可以有很多話。
// originals 是 Map(第幾行 → 日文標題)，用來和原網站的目錄對照。
// page 是網頁寫明的 {no, title}，有的話整份內容就是那一話。
// 不同作品的內容要存在一起時，每一份的 work 是作品的名稱
export function parseChapters(sources, page = null) {
  const finish = (chapters) => chapters.map((chapter) => ({ original: "", ...chapter, id: lastId += 1, size: removePictures(chapter.text).replace(/\s/g, "").length, pictures: listPictures(chapter.text).length }));
  if (page) return { chapters: finish(sources.map(({ text }) => ({ number: null, page: page.no, title: page.title, text }))), notes: [] };

  const parts = sources.map((source, index) => ({ index, name: source.name, work: source.work, ...parseSource(source) })).filter((part) => part.chapters.length);
  const hasWorks = new Set(parts.map(({ work }) => work)).size > 1;
  // 每一份的內容都寫了卷數或話數時，照內容排，檔名只用來排沒寫的
  const keyOf = ({ chapters: [{ volume, number }] }) => (volume ?? 0) * 1e6 + (number ?? 0);
  if (parts.every(({ chapters: [first] }) => first.volume || first.number !== null)) parts.sort((a, b) => keyOf(a) - keyOf(b));
  let chapters = parts.flatMap((part, i) => part.chapters.map((chapter) => Object.assign(chapter, { part: i })));

  if (isContinuous(chapters)) for (const chapter of chapters) delete chapter.volume;
  // 每個檔案一話時，標題的「第 1 話」前面可能還有序章，這時檔名的編號比較完整。順序和內容不同的檔名不採用
  const numbers = parts.map(({ name }) => Number((isReadableName(name) || /^\d{1,4}$/.test(name) ? name : "").normalize("NFKC").match(/\d+/)?.[0] ?? 0));
  const known = parts.flatMap(({ chapters: [{ number }] }, i) => (number === null ? [] : [{ number, file: numbers[i] }])).sort((a, b) => a.file - b.file);
  const isOrdered = known.every(({ number }, i) => !i || number > known[i - 1].number) && !(parts.length === 1 && known.length);
  if (parts.every((part) => part.isSingle) && !chapters.some((chapter) => chapter.volume) && isOrdered && new Set(numbers).size === parts.length && !numbers.includes(0)) {
    parts.forEach((part, i) => { part.chapters[0].number = numbers[i]; });
  }
  if (hasWorks && isCollection(parts)) {
    parts.sort((a, b) => a.index - b.index);
    joinWorks(parts);
    chapters = parts.flatMap((part) => part.chapters);
  }

  const notes = [];
  const before = parts.map((part) => part.before.trim()).filter(Boolean).join("\n");
  const empty = parts.reduce((sum, part) => sum + part.empty, 0);
  const ads = parts.flatMap((part) => part.ads);
  if (ads.length) notes.push(t("移除了 {0} 行網站廣告，例如「{1}」", ads.length, ads[0].trim().slice(0, 60)));
  if (before) notes.push(t("第一個標題之前有 {0} 個字沒有放進任何一話：「{1}…」", before.length, before.slice(0, 40).replace(/\s+/g, " ")));
  if (empty) notes.push(t("略過 {0} 個沒有內文的標題，例如目錄。", empty));
  return { chapters: finish(chapters), notes };
}

// 從一話譯文的開頭猜標題和話數，讓使用者確認。廣告和轉載資訊不會當成標題
export function guessHeading(text) {
  const lines = text.split("\n");
  const line = Math.max(firstLine(lines), 0);
  const heading = readHeading(lines[line]);
  const title = cleanTitle(lines[line]);
  const isTitle = heading || PLAIN_NUMBER.test(title.normalize("NFKC"))
    || (title.length <= 40 && !/^[「『（]/.test(title) && lines[line + 1]?.trim() === "");
  if (!isTitle) return { number: null, title: "", text: text.trim() };
  return {
    number: heading ? heading.number : headingNumber(title), title, line, ...(heading?.volume && { volume: heading.volume }),
    text: [...lines.slice(0, line), ...lines.slice(line + 1)].join("\n").trim(),
  };
}
