// 名詞對照表：修改譯名、從譯文整理名詞，以及把章節裡的舊譯名換成新的
import { locale, t, translateMessage } from "./i18n.js";
import { api } from "./api.js";
import { $, element } from "./dom.js";

const FIELDS = { ja: "原文", zh: "譯名", type: "類型", old: "舊譯名" };
let hooks; // {guard, toast, startQueue}
let bookId = "";
let bookTitle = "";
let numbers = []; // 書庫裡有哪些話
let loaded = []; // 打開頁面時就有的名詞，之後才由翻譯加入的不能因為畫面上沒有就刪掉

function termRow(term) {
  const row = element("tr", {},
    ...Object.entries(FIELDS).map(([name, label]) =>
      element("td", {}, element("input", { value: name === "type" ? t(term.type) : term[name], name, lang: name === "ja" ? "ja" : "", ariaLabel: t(label) }))),
    element("td", { textContent: translateMessage(term.source) }),
    element("td", {}, element("button", { textContent: t("刪除"), onclick: () => row.remove() })));
  row.original = term;
  return row;
}

async function loadTerms() {
  const { terms } = await api.readGlossary(bookId);
  loaded = terms.map(({ ja, zh }) => [ja, zh]);
  $("terms").replaceChildren(...terms.map(termRow));
}

async function saveTerms() {
  const terms = [...$("terms").rows].map((row) => {
    const term = Object.fromEntries([...row.querySelectorAll("input")].map(({ name, value }) => [name, value]));
    const { zh, source, type } = row.original;
    if (term.type === t(type)) term.type = type; // 檔案裡一律存中文
    return { ...term, before: zh, source: term.zh === zh ? source : "自己修改" };
  });
  await api.updateGlossary(bookId, terms, loaded);
  await loadTerms();
}

export async function showGlossary(book) {
  bookId = book.id;
  bookTitle = book.title;
  $("glossary-book").textContent = t("{0}（書名來源：{1}）", book.title, translateMessage(decodeURI(book.source)));
  $("find-terms").disabled = !book.chapters.length;
  await loadTerms();
  numbers = book.chapters.map((chapter) => chapter.no);
}

// 更新譯文

const readRange = () => [Number($("rename-first").value), Number($("rename-last").value)];

function showPlan({ changes, chapters, skipped }) {
  const count = changes.reduce((sum, change) => sum + change.count, 0);
  const current = chapters.filter((chapter) => !chapter.old).length;
  const old = chapters.length - current;
  $("rename-summary").textContent = count
    ? t("會更新 {0} 話{1}，共 {2} 處。直接換字，不用 AI，花費 0 token。", current, old ? t("和 {0} 份舊版本", old) : "", count)
    : t("這個範圍裡沒有需要更新的譯名。");
  $("rename-changes").replaceChildren(...changes.map(({ before, after, count: times }) =>
    element("li", { textContent: t("{0} → {1}：{2} 處", before, after, times) })));
  $("rename-chapters").replaceChildren(...chapters.map(({ no, title, count: times, old: isOld }) =>
    element("li", { textContent: t("第 {0} 話　{1}{2}：{3} 處", no, title, isOld ? t("（舊版本）") : "", times) })));
  $("rename-details").hidden = !count;
  $("rename-skipped").textContent = skipped.length
    ? t("不會更新：{0}。只有一個字，或和其他名詞的譯名相同，容易換錯。", skipped.join("、")) : "";
  $("rename-apply").disabled = !count;
  return count;
}

async function preview() {
  const [first, last] = readRange();
  if (!first || !last || first > last) {
    showPlan({ changes: [], chapters: [], skipped: [] });
    $("rename-summary").textContent = t("請填寫正確的範圍。");
    return 0;
  }
  return showPlan(await api.renameTerms(bookId, first, last, false));
}

// 每次打開都先選全部章節
const previewAll = () => {
  $("rename-first").value = Math.min(...numbers);
  $("rename-last").value = Math.max(...numbers);
  return preview();
};

export function startGlossary(options) {
  hooks = options;
  const { guard, toast } = hooks;
  $("add-term").onclick = () => { // 按鈕在上方，所以新的一列也加在最上面
    const row = termRow({ ja: "", zh: "", type: "其他", old: "", source: "自己新增" });
    $("terms").prepend(row);
    row.querySelector("input").focus();
  };
  $("save-terms").onclick = guard(async () => {
    await saveTerms();
    toast(t("已儲存對照表。"));
    if (await previewAll()) $("rename-dialog").showModal();
  });
  $("rename-terms").onclick = guard(async () => {
    await saveTerms();
    await previewAll();
    $("rename-dialog").showModal();
  });
  $("rename-first").oninput = $("rename-last").oninput = guard(preview);
  $("rename-close").onclick = () => $("rename-dialog").close();
  $("rename-apply").onclick = guard(async () => {
    $("rename-apply").disabled = true; // 避免連按兩次
    $("rename-dialog").close();
    const { chapters, changes } = await api.renameTerms(bookId, ...readRange(), true);
    await hooks.refresh();
    toast(t("已更新 {0} 話，共 {1} 處。", chapters.filter((chapter) => !chapter.old).length, changes.reduce((sum, change) => sum + change.count, 0)));
  });
  $("find-terms").onclick = guard(async () => {
    const { size, uses } = await api.planTerms(bookId);
    if (!confirm(t("要請 AI 從《{0}》的全部章節整理名詞嗎？\n\n{1}", bookTitle, describeUses(size, uses)))) return;
    await saveTerms(); // 還沒儲存的修改先存起來，整理完會重新顯示
    await api.findTerms(bookId, "");
    await hooks.startQueue(false);
  });
}

// 中文、日文大約一個字一個 token
export function describeUses(size, uses) {
  const amount = new Intl.NumberFormat(locale, size < 10000 ? {} : { notation: "compact", maximumFractionDigits: 1 }).format(size);
  return t("大約花費 {0} token，用 {1} 次 AI。使用 Gemini 時會改用輕量模型，不佔翻譯用的次數。", amount, uses);
}

// 整理完名詞時，正在看對照表就更新
export async function reloadTerms() {
  if (!$("view-glossary").hidden) await loadTerms();
}
