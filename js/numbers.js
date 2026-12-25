// 更正書庫裡已經存錯的話數
import { t } from "./i18n.js";
import { $, element } from "./dom.js";
import { headingNumber, volumePlace } from "./split.js";
import { matchToc } from "./toc.js";
import { listItems, placeItems } from "./volumes.js";

const STATUS = { page: "已確認", toc: "已和目錄對照", guess: "依標題推算", volume: "依卷數排列" };

function toItem({ title, original }) {
  const number = headingNumber(title);
  // 話數排錯時，記下的原文標題可能是另一話的，和標題的話數不同就不採用
  const conflict = number !== null && headingNumber(original) !== null && headingNumber(original) !== number;
  return { title, original: conflict ? "" : original, number: number ?? headingNumber(original) };
}

// 已經存進書庫的章節當中，從原網頁複製的都有正確的話數和日文標題，和目錄一樣可以用來對照
export function addEvidence(book, toc) {
  const episodes = { ...toc.episodes };
  for (const chapter of book.chapters) {
    for (const item of [chapter, ...chapter.versions]) {
      if (item.sure === "page" && item.original) episodes[chapter.no] ??= item.original;
    }
  }
  return { ...toc, episodes };
}

// items 是依順序排好的章節，每一項是 {no, sure, page_no, title, original}。
// 使用者填的話數也會檢查：對得上目錄就以目錄為準，對不上才照使用者填的
function resolve(items, toc) {
  const toChapter = (item, manual) => ({
    ...toItem(item), current: item.no, manual, place: volumePlace(item) ? item.no : undefined,
    page: item.sure === "manual" ? item.page_no ?? undefined : item.sure ? item.no : undefined,
  });
  const first = matchToc(items.map((item) => toChapter(item)), toc);
  if (!items.some((item) => item.sure === "manual")) return first;
  return matchToc(items.map((item, i) => toChapter(item, item.sure === "manual" && first[i].origin === "guess" ? item.no : undefined)), toc);
}

// 有分卷的目錄時，先照目錄排好各卷的章節，剩下的才依話數決定
function findNumbers(book, toc) {
  if (!toc.volumes?.length) return resolve(book.chapters, toc);
  const { places } = placeItems(book.chapters.map((chapter) => ({ ...chapter, version: null })), toc.volumes);
  const isLinked = book.id.startsWith("n");
  const others = isLinked ? resolve(book.chapters.filter((_, i) => !places[i]), toc) : [];
  return places.map((no, i) => (no ? { no, origin: "volume" } : others.shift() ?? { no: book.chapters[i].no, origin: "volume" }));
}

// 照分卷的目錄更正。疊在同一話的不同短篇會各自回到自己的位置
function planVolumes(book, toc) {
  const items = listItems(book);
  const { places } = placeItems(items, toc.volumes);
  const moves = items.flatMap(({ no, version }, i) => (places[i] && places[i] !== no ? [{ no, version, to: places[i], isPlace: true }] : []));
  const placed = new Set(items.filter((item, i) => item.version === null && places[i]).map(({ no }) => no));
  const rest = { ...book, chapters: book.chapters.filter(({ no }) => !placed.has(no)) };
  return book.id.startsWith("n") && rest.chapters.length ? [...moves, ...planMoves(rest, { ...toc, volumes: [] })] : moves;
}

// 舊版本其實是另一話，只是因為話數錯誤才被當成同一話
function isOther(chapter, version) {
  const [a, b] = [toItem(chapter), toItem(version)];
  return a.number !== b.number || Boolean(a.number === null && a.original && b.original && a.original !== b.original);
}

// 要更正的章節，回傳 [{no, version, to}]
export function planMoves(book, toc) {
  if (toc.volumes?.length) return planVolumes(book, toc);
  const items = book.chapters.flatMap((chapter) => [
    { ...chapter, version: null },
    ...chapter.versions.filter((version) => isOther(chapter, version)).map((version) => ({ ...version, no: chapter.no, version: version.id })),
  ].sort((a, b) => (toItem(a).number ?? Infinity) - (toItem(b).number ?? Infinity)));
  const found = resolve(items, toc);
  return items.flatMap((item, i) => {
    const to = found[i].no;
    if (to === item.no) return [];
    const together = item.version ? [] : item.versions.filter((version) => !isOther(item, version));
    return [item.version, ...together.map((version) => version.id)].map((version) => ({ no: item.no, version, to }));
  });
}

// 這些更正會不會改到使用者自己填的話數
export const changesManual = (book, moves) => moves.some(({ no, version }) => {
  const chapter = book.chapters.find((item) => item.no === no);
  return (version ? chapter.versions.find((item) => item.id === version) : chapter).sure === "manual";
});

export function describeMoves(moves) {
  return t("已自動更正 {0} 話的話數，譯文都保留。", new Set(moves.map(({ no, to }) => `${no}/${to}`)).size);
}

// 依標題推算的章節。原網站可能不同，但不影響閱讀順序；有目錄才能確定
export const guessedChapters = (book, toc) => {
  const found = findNumbers(book, toc);
  return book.chapters.filter((_, i) => found[i].origin === "guess");
};

// 顯示可以自己修改的清單，onRemove 是按下刪除時的動作。回傳的函式會讀取使用者改過的話數
export function showNumbers(book, toc, onRemove) {
  const found = findNumbers(book, toc);
  const rows = book.chapters.map((chapter, i) => {
    const input = element("input", { type: "number", min: 1, value: chapter.no, ariaLabel: t("{0} 的話數", chapter.title) });
    const original = element("small", { lang: "ja" });
    const status = element("td");
    const node = element("tr", {}, element("td", {}, input), element("td", {}, chapter.title, original), status,
      element("td", {}, element("button", { type: "button", textContent: t("刪除"), onclick: () => onRemove(chapter) })));
    return { chapter, input, original, status, node, found: found[i] };
  });
  const describe = ({ chapter, found: { no, origin } }, number) => {
    if (!book.id.startsWith("n")) return "";
    if (origin === "volume" && number === no) return t(STATUS.volume);
    if (number > (toc.total ?? Infinity)) return t("⚠ 原網站只有 {0} 話", toc.total);
    if (chapter.sure === "keep" && number === chapter.no) return t("照您填的");
    if (number !== chapter.no && origin !== "page" && origin !== "toc") return t("照您填的");
    if (origin === "manual") return t("照您填的");
    return number === no ? (STATUS[origin] ? t(STATUS[origin]) : "") : t("⚠ 應該是第 {0} 話", no);
  };
  const update = () => {
    const numbers = rows.map((row) => Number(row.input.value));
    let problems = 0;
    rows.forEach((row, i) => {
      const invalid = !Number.isInteger(numbers[i]) || numbers[i] < 1;
      const isMerged = numbers.indexOf(numbers[i]) !== numbers.lastIndexOf(numbers[i]);
      if (invalid) problems += 1;
      row.input.classList.toggle("invalid", invalid);
      const label = describe(row, numbers[i]);
      row.status.textContent = invalid ? t("話數不正確") : isMerged && !label.startsWith("⚠") ? t("會合併，較新的當主要版本") : label;
      row.status.classList.toggle("problem", invalid || label.startsWith("⚠"));
      const title = toc.episodes[numbers[i]];
      row.original.textContent = title ? t("原網站第 {0} 話：{1}", numbers[i], title) : "";
    });
    $("save-numbers").disabled = problems > 0 || rows.every((row, i) => numbers[i] === row.chapter.no);
  };
  for (const row of rows) row.input.oninput = update;

  $("numbers-book").textContent = book.title;
  $("numbers-rows").replaceChildren(...rows.map((row) => row.node));
  update();

  return () => rows.filter((row) => Number(row.input.value) !== row.chapter.no).flatMap(({ chapter, input }) =>
    [null, ...chapter.versions.map((version) => version.id)].map((version) => ({ no: chapter.no, version, to: Number(input.value), manual: true })));
}
