// 存入書庫前的確認清單，「AI 翻譯」和「貼上譯文」共用
import { t } from "./i18n.js";
import { element } from "./dom.js";
import { placeUnnumbered, placeVolumes, volumePlace } from "./split.js";
import { matchToc, neededPages, pageLinks } from "./toc.js";
import { hasVolumes, isExtra } from "./volumes.js";

const ORIGINS = { page: "已確認", toc: "已和目錄對照", manual: "自己填的", guess: "依標題推算" };

function missing(numbers) {
  const sorted = [...numbers].sort((a, b) => a - b);
  const gaps = [];
  sorted.slice(1).forEach((no, i) => {
    const [from, to] = [sorted[i] + 1, no - 1];
    if (from <= to) gaps.push(from === to ? `${from}` : `${from}～${to}`);
  });
  return gaps;
}

// 每一話是 {id, title, original, number, page, size, model, …}，id 相同的視為同一份，更新清單時會保留使用者改過的內容。
// 同一話有好幾份時只佔一列，最新的（排在最後的）是主要版本，可以在話數下面改選
// target 是選擇小說的欄位，放在表格上方
export function createBatch({ onSave, onDiscard, target: chooser = null }) {
  const node = document.getElementById("batch-template").content.firstElementChild.cloneNode(true);
  const $ = (name) => node.querySelector(`[data-id="${name}"]`);
  if (chooser) {
    $("target").append(chooser);
    $("target").hidden = false;
  }
  let rows = [];
  let groups = [];
  // ncode 是空字串時，代表小說沒有原網站的網址，話數只依標題決定
  let book = { ncode: "", existing: new Set(), saved: [], toc: { episodes: {}, serial: true, total: null } };

  const numberOf = (row) => Number(row.no.value);
  const isValid = (no) => Number.isInteger(no) && no >= 1;

  function createRow(chapter) {
    const row = { chapter };
    row.check = element("input", { type: "checkbox", checked: true, ariaLabel: t("存入 {0}", chapter.title) });
    row.no = element("input", { type: "number", min: 1, ariaLabel: t("話數") });
    row.versions = element("select", { ariaLabel: t("主要版本") });
    row.title = element("input", { value: chapter.title, ariaLabel: t("標題") });
    row.original = element("small", { lang: "ja" });
    row.model = element("small");
    row.pictures = element("small", { textContent: chapter.pictures ? t("{0} 張圖片", chapter.pictures) : "" });
    row.status = element("td");
    row.no.oninput = () => { chapter.manual = numberOf(row); update(); };
    row.no.onchange = regroup; // 填完才合併，避免輸入到一半就變動
    row.check.onchange = row.title.oninput = update;
    row.versions.onchange = () => {
      const { all } = groups.find((group) => group.main === row);
      for (const other of all) {
        other.chosen = other === all[row.versions.value];
        other.check.checked = row.check.checked;
      }
      regroup();
    };
    const isLow = chapter.model?.includes("品質可能較低");
    row.model.replaceChildren(isLow ? t("⚠ 較低階的模型：") : "", chapter.model?.replace(/（.*?）/g, "") ?? "");
    row.model.className = isLow ? "low" : "";
    row.node = element("tr", {},
      element("td", {}, row.check), element("td", {}, row.no, row.versions), element("td", {}, row.title, row.original, row.model, row.pictures),
      element("td", { textContent: chapter.size.toLocaleString() }), row.status);
    return row;
  }

  function show(chapters, target, notes = []) {
    const known = new Map(rows.map((row) => [row.chapter.id, row]));
    const hasNew = chapters.some(({ id }) => !known.has(id));
    rows = chapters.map((chapter) => known.get(chapter.id) ?? createRow(chapter));
    if (hasNew) for (const row of rows) row.chosen = false; // 新加入的才是最新的版本
    $("notes").replaceChildren(...notes.map((text) => element("li", { textContent: text })));
    updateBook(target);
  }

  // 換了要存進的小說，或貼上新的目錄時，重新決定話數
  function updateBook(target) {
    book = target;
    const chapters = rows.map((row) => row.chapter);
    placeVolumes(chapters, book.saved);
    placeUnnumbered(chapters, book.saved, book.toc.episodes);
    const numbers = matchToc(chapters, book.toc);
    rows.forEach((row, i) => {
      row.no.value = numbers[i].no;
      row.origin = numbers[i].origin;
    });
    if (rows.length) $("start").value = rows[0].no.value;
    $("order").hidden = Boolean(book.ncode) || numbers.some(({ origin }) => origin === "volume");
    regroup();
  }

  function regroup() {
    const byNumber = new Map();
    for (const row of rows) {
      const key = isValid(numberOf(row)) ? numberOf(row) : row;
      byNumber.set(key, [...(byNumber.get(key) ?? []), row]);
    }
    groups = [...byNumber.values()].map((all) => ({ all, main: all.find((row) => row.chosen) ?? all.at(-1) }));
    groups.sort((a, b) => numberOf(a.main) - numberOf(b.main));
    for (const { all, main } of groups) {
      main.versions.hidden = all.length < 2;
      main.versions.replaceChildren(...all.map((row, i) => element("option", {
        value: i, selected: row === main,
        textContent: t("{0}：{1}（{2} 字）", i === all.length - 1 ? t("最新") : t("第 {0} 份", i + 1), row.title.value, row.chapter.size.toLocaleString()),
      })).reverse());
    }
    const nodes = groups.map(({ main }) => main.node);
    // 順序沒變時不要重放，免得打斷正在輸入的欄位
    if (nodes.length !== $("rows").children.length || nodes.some((item, i) => item !== $("rows").children[i])) $("rows").replaceChildren(...nodes);
    update();
  }

  const keepsBoth = () => $("existing").value === "add";
  const willSave = ({ main }) => main.check.checked && (keepsBoth() || !book.existing.has(numberOf(main)));

  function update() {
    let problems = 0;
    for (const { all, main } of groups) {
      const no = numberOf(main);
      if (main.chapter.manual !== undefined) main.origin = "manual";
      const problem = !main.check.checked ? "" : !isValid(no) ? t("話數不正確") : main.title.value.trim() ? "" : t("要填標題");
      if (problem) problems += 1;
      const exists = book.existing.has(no);
      const saving = !main.check.checked ? t("不存入") : !exists ? t("新增") : keepsBoth() ? t("新版本，舊的保留") : t("已存在，略過");
      const others = all.length > 1 ? t("另外 {0} 份留成舊版本", all.length - 1) : "";
      const origin = book.ncode && ORIGINS[main.origin];
      const place = volumePlace({ no, title: main.title.value });
      const parts = problem ? [problem] : [saving, others, place ? t("第 {0} 卷的第 {1} 篇", place.volume, place.index) : origin && t(origin)].filter(Boolean);
      main.status.replaceChildren(...parts.flatMap((part, i) => (i ? ["\n", part] : [part])));
      main.status.className = problem ? "problem" : "";
      const original = book.toc.episodes[no];
      main.original.textContent = original ? (place || book.toc.volumes?.length ? original : t("原網站第 {0} 話：{1}", no, original)) : main.chapter.original ? t("原文標題：{0}", main.chapter.original) : "";
    }
    const saving = groups.filter(willSave);
    const gaps = missing(groups.filter(({ main }) => main.check.checked && isValid(numberOf(main)) && !volumePlace({ no: numberOf(main), title: main.title.value }) && !(hasVolumes(book.saved) && isExtra({ no: numberOf(main), title: main.title.value }))).map(({ main }) => numberOf(main)));
    const checked = groups.filter(({ main }) => main.check.checked).length;
    $("all").checked = groups.length > 0 && checked === groups.length;
    $("all").indeterminate = checked > 0 && checked < groups.length;
    const repeated = groups.filter(({ all }) => all.length > 1).length;
    $("summary").replaceChildren(
      t("找到 {0} 話，會存入 {1} 話。", groups.length, saving.length),
      repeated ? t("其中 {0} 話有好幾個版本，可以在話數下面選主要版本。", repeated) : "",
      gaps.length ? t("中間缺第 {0} 話。", gaps.join("、")) : "",
    );
    $("problem").textContent = problems ? t("有些話數或標題需要修改，也可以取消勾選不要的章節。") : "";
    $("existing-row").hidden = !groups.some(({ main }) => book.existing.has(numberOf(main)));

    const guesses = book.ncode ? saving.filter(({ main }) => main.origin === "guess") : [];
    showGuesses(guesses.map(({ main }) => numberOf(main)));
    $("save").textContent = t("存入 {0} 話", saving.length);
    $("save").disabled = problems > 0 || !saving.length;
    $("discard").hidden = !onDiscard || groups.every(({ main }) => main.check.checked);
  }

  function showGuesses(numbers) {
    $("guess").hidden = !numbers.length;
    if (!numbers.length) return;
    const { episodes, total } = book.toc;
    const pages = neededPages(numbers, episodes, total);
    $("guess").hidden = !pages.length;
    $("guess-pages").replaceChildren(...pageLinks(book.ncode, pages, total));
  }

  // 同一話的主要版本排在最後，存入時才會是目前的版本
  const chosenChapters = () => groups.filter(willSave).flatMap(({ all, main }) => [...all.filter((row) => row !== main), main].map((row) => ({
    id: row.chapter.id, no: numberOf(main), title: row.title.value.trim() || main.title.value, text: row.chapter.text,
    // 推測的話數可能是錯的，所以不採用目錄上的標題，之後才能再對照
    original_title: row.chapter.original || (["guess", "manual"].includes(main.origin) ? "" : book.toc.episodes[numberOf(main)] ?? ""),
    origin: book.ncode ? main.origin : "guess",
  })));

  $("existing").onchange = update;
  $("all").onchange = () => {
    for (const row of rows) row.check.checked = $("all").checked;
    update();
  };
  $("renumber").onclick = () => {
    let no = Number($("start").value) || 1;
    for (const { all, main } of groups) {
      if (!main.check.checked) continue;
      for (const row of all) row.no.value = row.chapter.manual = no;
      no += 1;
    }
    regroup();
  };
  $("save").onclick = () => onSave(chosenChapters());
  $("discard").onclick = () => onDiscard(groups.filter(({ main }) => !main.check.checked).flatMap(({ all }) => all.map((row) => row.chapter.id)));

  // 還有要修改的地方時回傳 null
  const getChapters = () => (groups.some(({ main }) => main.status.className) ? null : chosenChapters());

  return { node, show, updateBook, getChapters };
}
