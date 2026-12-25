// 用原網站的目錄決定每一話的話數。原網站的話數包含序章、番外和短篇，可能和標題寫的不同。
import { siteUrl } from "./links.js";
import { t } from "./i18n.js";
import { element } from "./dom.js";
import { headingNumber } from "./split.js";

const PAGE_SIZE = 100; // 原網站的目錄每頁 100 話

const normalize = (title) => title.normalize("NFKC").replace(/[\s\p{P}\p{S}]/gu, "").toLowerCase();

// 有些小說每一部都從第 1 話重新開始。同一份清單裡又出現標題不同的第 1 話時，接在前一話後面繼續算
function continuousNumbers(chapters) {
  const titles = new Map();
  let base = 0;
  let last = 0;
  return chapters.map(({ number, title }) => {
    if (number === null) return null;
    const key = normalize(title);
    if (number === 1 && last > 1 && titles.has(1) && titles.get(1) !== key) base = last;
    if (!base && !titles.has(number)) titles.set(number, key);
    last = number + base;
    return last;
  });
}

// 從已經確定的話推算這一話比標題多幾話（序章、番外也各占一話）。anchors 是依 number 排好的 [{number, no}]
function estimate(number, extras, anchors) {
  const low = anchors.findLast((anchor) => anchor.number <= number) ?? { number: 0, no: 0 };
  const high = anchors.find((anchor) => anchor.number >= number);
  const shift = low.no - low.number;
  const more = shift + extras(low.number);
  if (!high) return number + more;
  const limit = high.no - high.number;
  // 標題不是從第 1 話開始，或編號不規則時，照最接近的那一話推算
  if (limit < shift) return number + (high.number - number < number - low.number ? limit : more);
  const between = high.number === low.number ? 0 : Math.round(((limit - shift) * (number - low.number)) / (high.number - low.number));
  return number + Math.min(Math.max(shift + between, more), limit);
}

// episodes 是 {話數: 日文標題}。回傳每一話的 {no, origin}：
//   page 複製的網頁寫明、toc 和目錄對上、manual 使用者填的、volume 依卷數、guess 推算
// chapters 要依順序排好。current 是在書庫裡目前的話數，剛貼上的沒有
export function matchToc(chapters, toc) {
  // 照卷數排的已經決定好位置，和原網站的話數無關
  const isPlaced = (chapter) => Boolean(chapter.place) && !chapter.manual;
  const others = matchEpisodes(chapters.filter((chapter) => !isPlaced(chapter)), toc);
  return chapters.map((chapter) => (isPlaced(chapter) ? { no: chapter.place, origin: "volume" } : others.shift()));
}

function matchEpisodes(chapters, { episodes, serial, total }) {
  const rows = Object.entries(episodes).map(([no, title]) => ({ no: Number(no), key: normalize(title), number: headingNumber(title) }));
  const hasAllBefore = (no) => Array.from({ length: no - 1 }, (_, i) => i + 1).every((i) => episodes[i] !== undefined);
  const numbers = continuousNumbers(chapters);
  // 話數和標題差太多，前面的目錄又還沒貼時，不能確定是同一話
  const isClose = (row, number) => row.no - number <= row.no * 0.3;
  const candidates = chapters.map((chapter, i) => {
    const keys = [chapter.original, chapter.title].filter(Boolean).map(normalize).filter(Boolean);
    const same = rows.filter((row) => keys.includes(row.key));
    if (same.length) return same.map((row) => row.no);
    if (chapter.number === null) return [];
    const isLater = numbers[i] !== chapter.number; // 第二部以後的，不會排在前面
    return rows.filter((row) => row.number === chapter.number && (!isLater || row.no >= numbers[i]))
      .filter((row) => isClose(row, numbers[i]) || hasAllBefore(row.no)).map((row) => row.no);
  });
  const result = chapters.map((chapter, i) => {
    if (chapter.manual) return { no: chapter.manual, origin: "manual" };
    if (chapter.page) return { no: chapter.page, origin: "page" };
    if (!serial && chapters.length === 1) return { no: 1, origin: "page" }; // 短篇沒有目錄，只有一話
    if (candidates[i].includes(chapter.current)) return { no: chapter.current, origin: "toc" };
    return candidates[i].length === 1 ? { no: candidates[i][0], origin: "toc" } : null;
  });

  // 話數剛好和原網站一樣多，順序也對得上，就是完整的一部
  const isOrdered = numbers.filter((number) => number !== null).every((number, i, all) => i === 0 || number > all[i - 1]);
  if (chapters.length > 1 && chapters.length === total && isOrdered && result.every((item, i) => !item || item.no === i + 1)) {
    return result.map((item, i) => item ?? { no: i + 1, origin: "toc" });
  }

  const hasRows = (before, after) => Array.from({ length: after - before - 1 }, (_, i) => before + 1 + i).every((no) => episodes[no] !== undefined);

  // 同名的標題，或目錄裡找不到的標題，看前後兩話能不能確定位置
  for (let changed = true; changed;) {
    changed = false;
    for (let i = 0; i < result.length; i += 1) {
      if (result[i]) continue;
      let next = i;
      while (next < result.length && !result[next]) next += 1;
      const before = result[i - 1]?.no;
      const after = result[next]?.no;
      const inGap = (no) => (before === undefined || no > before) && (after === undefined || no < after);
      // 標題翻譯後對不上的番外：前後兩話之間，目錄上只有一話沒寫話數時就是它
      const isBounded = before !== undefined && after !== undefined && hasRows(before, after);
      const between = (candidates[i].length || numbers[i] !== null || !isBounded ? candidates[i] : rows.filter((row) => row.number === null).map((row) => row.no)).filter(inGap);
      const fills = before !== undefined && after !== undefined && after - before === next - i + 1;
      const no = fills ? before + 1 : between.length === 1 ? between[0] : null;
      if (no && episodes[no] !== undefined) {
        result[i] = { no, origin: "toc" };
        changed = true;
      }
    }
  }

  // 剩下的從前後已經確定的話推算。書庫裡使用者改過的可能有誤，不用來推算其他話
  const isReliable = (i) => result[i] && (result[i].origin !== "manual" || chapters[i].current === undefined);
  const anchors = [
    ...rows.filter((row) => row.number !== null && isClose(row, row.number)),
    ...result.flatMap((item, i) => (isReliable(i) && numbers[i] !== null ? [{ no: item.no, number: numbers[i] }] : [])),
  ].sort((a, b) => a.number - b.number || a.no - b.no);
  const isSure = result.map(Boolean);
  const isAnchor = result.map((_, i) => isReliable(i));
  result.forEach((item, i) => {
    if (item || numbers[i] === null) return;
    // 清單裡排在這一話前面、還沒算進去的序章和番外
    const extras = (from) => {
      let count = 0;
      for (let k = i - 1; k >= 0 && !(numbers[k] !== null && numbers[k] <= from); k -= 1) if (numbers[k] === null) count += 1;
      return count;
    };
    // 不會超出清單裡前後兩個已確定的話。順序和標題話數相反的不能拿來比較
    const isUsable = (k, sign) => isAnchor[k] && (numbers[k] === null || (numbers[k] - numbers[i]) * sign > 0);
    const before = result.findLastIndex((_, k) => k < i && isUsable(k, -1));
    const after = result.findIndex((_, k) => k > i && isUsable(k, 1));
    const least = before < 0 ? 1 : result[before].no + i - before;
    const most = after < 0 ? Infinity : result[after].no - (after - i);
    const no = estimate(numbers[i], extras, anchors);
    result[i] = { no: least <= most ? Math.min(Math.max(no, least), most) : Math.max(no, 1), origin: "guess" };
  });
  // 標題沒有寫話數的，跟著前一話；前面沒有時，排在後一話之前
  const next = (i) => result.findIndex((item, k) => k > i && item);
  result.forEach((item, i) => {
    if (item) return;
    const near = i > 0 ? i - 1 : next(i);
    const { current } = chapters[i];
    let no = current ?? i + 1;
    if (near >= 0) {
      const from = chapters[near].current;
      no = current !== undefined && from !== undefined ? current + result[near].no - from : result[near].no + (i - near);
    }
    result[i] = { no: Math.max(no, 1), origin: "guess" };
  });

  // 推算的話數撞到內容不同的另一話時，往後找空的位置，兩話才不會混在一起
  const used = new Map();
  const add = (no, i) => used.set(no, [...(used.get(no) ?? []), i]);
  result.forEach(({ no }, i) => { if (isSure[i]) add(no, i); });
  const isSame = (i, k) => (numbers[i] === null && numbers[k] === null ? (Boolean(total) && isSure[k]) || normalize(chapters[i].title) === normalize(chapters[k].title) : numbers[i] === numbers[k]);
  // 目錄上寫的是另一話的位置也不能用。其他網站的目錄和書庫是同一種語言，標題不同就是不同的內容
  const isFree = (no, i) => (used.get(no) ?? []).every((k) => isSame(i, k))
    && [null, chapters[i].number].includes(headingNumber(episodes[no] ?? ""));
  result.forEach((item, i) => {
    if (isSure[i]) return;
    let { no } = item;
    while (!isFree(no, i)) no += 1;
    if (total && no > total) {
      let lower = Math.min(item.no, total);
      while (lower > 0 && !isFree(lower, i)) lower -= 1;
      no = lower || no;
    }
    item.no = no;
    add(no, i);
  });
  return result;
}

// 其他網站的目錄只有標題，依順序當成話數。標題寫的話數和順序固定差幾話時（例如第二頁），照標題的話數。
// 和書庫裡的 chapters 完全對不上時回傳 null，可能是別部小說的目錄
export function countContents(titles, chapters) {
  const numbers = titles.map(headingNumber);
  const shifts = new Set(numbers.flatMap((number, i) => (number === null ? [] : [number - i - 1])));
  const [shift] = shifts;
  const start = shifts.size === 1 && shift > 0 ? shift : 0;
  const names = new Set(titles.map(normalize));
  const isSame = chapters.some(({ title }) => names.has(normalize(title)) || (headingNumber(title) !== null && numbers.includes(headingNumber(title))));
  return isSame ? Object.fromEntries(titles.map((title, i) => [start + i + 1, title])) : null;
}

// 還需要哪幾頁目錄才能確認這些話數
export function neededPages(numbers, episodes, total) {
  const pages = new Set(numbers.map((no) => Math.ceil(no / PAGE_SIZE)));
  return [...pages].filter((page) => {
    const last = Math.min(page * PAGE_SIZE, total ?? Infinity);
    for (let no = (page - 1) * PAGE_SIZE + 1; no <= last; no += 1) if (episodes[no] === undefined) return true;
    return false;
  }).sort((a, b) => a - b);
}

export const pageLinks = (ncode, pages, total) => pages.map((page) => {
  const last = Math.min(page * PAGE_SIZE, total ?? Infinity);
  return element("a", {
    className: "button", target: "_blank", rel: "noreferrer",
    href: `${siteUrl(ncode)}${page > 1 ? `?p=${page}` : ""}`,
    textContent: t("打開目錄第 {0} 頁（第 {1}～{2} 話）", page, (page - 1) * PAGE_SIZE + 1, last),
  });
});
