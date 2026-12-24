// AI 翻譯的排隊、進度，以及翻好後等待存入的清單
import { t, translateMessage } from "./i18n.js";
import { api } from "./api.js";
import { keepAwake } from "./app.js";
import { createBatch } from "./batch.js";
import { $, element } from "./dom.js";
import { headingNumber } from "./split.js";

const STATES = { waiting: "等待處理", running: "處理中", failed: "失敗" };
const lists = new Map(); // 每部小說一份清單：{section, heading, batch}
let hooks; // {readTarget, findBook, onSaved, guard, showProgress, onFinish}
let watching = false;

export const startDrafts = (options) => { hooks = options; };

const toChapter = (item) => ({
  id: item.id, title: item.title, original: item.original, page: item.no ?? undefined,
  number: headingNumber(item.original) ?? headingNumber(item.title), size: item.size, model: item.model,
});

function createList(book) {
  const batch = createBatch({
    onSave: hooks.guard(async (chapters) => {
      const { toc } = await hooks.readTarget(book);
      const saved = await api.saveDrafts(book, chapters, toc.episodes);
      await hooks.onSaved(saved, new Set(chapters.map((chapter) => chapter.no)).size);
    }),
    onDiscard: hooks.guard(async (ids) => {
      if (!confirm(t("要刪除沒勾選的 {0} 份譯文嗎？刪除後無法復原，要再翻譯一次才有。", ids.length))) return;
      await removeItems(ids);
    }),
  });
  const heading = element("h2");
  const section = element("section", { className: "draft-book" }, heading, batch.node);
  $("done").append(section);
  return { section, heading, batch };
}

async function render({ items, titles, job }) {
  hooks.onRender(items, titles);
  const title = (book) => hooks.findBook(book)?.title ?? titles[book] ?? book;
  const unfinished = items.filter((item) => item.state !== "done");
  const chapters = unfinished.filter((item) => item.kind !== "terms").length;
  $("queue").hidden = !unfinished.length;
  $("queue-summary").textContent = chapters ? t("還有 {0} 話沒翻好", chapters) : t("還沒整理好的名詞");
  $("queue-list").replaceChildren(...unfinished.map((item) => element("li", {},
    element("span", {}, (item.kind === "terms" ? translateMessage(item.original) : item.original) || t("（無標題）"), element("small", {
      className: item.state === "failed" ? "problem" : "hint",
    }, title(item.book), "　", t(STATES[item.state]), "　", translateMessage(item.error) ?? "")),
    element("button", { textContent: t("移除"), hidden: item.state === "running", onclick: hooks.guard(() => removeItems([item.id])) }))));
  $("queue-start").hidden = job.running;
  $("queue-clear").onclick = hooks.guard(() => removeItems(unfinished.filter((item) => item.state !== "running").map((item) => item.id)));

  const books = new Map();
  for (const item of items) if (item.state === "done") books.set(item.book, [...(books.get(item.book) ?? []), item]);
  for (const [book, list] of lists) {
    if (books.has(book)) continue;
    list.section.remove();
    lists.delete(book);
  }
  for (const [book, done] of books) {
    if (!lists.has(book)) lists.set(book, createList(book));
    const { heading, batch } = lists.get(book);
    heading.textContent = t("翻好了：{0}", title(book));
    batch.show(done.map(toChapter), await hooks.readTarget(book));
  }
  $("draft-count").textContent = items.length;
  $("draft-count").title = t("{0} 項待處理", items.length);
  $("draft-count").hidden = !items.length;
}

async function removeItems(ids) {
  await api.removeDrafts(ids);
  await showDrafts();
}

let shown = ""; // 內容沒變時不重畫，避免打斷使用者的操作

async function load(force) {
  const status = await api.readDrafts();
  const key = JSON.stringify([status.items, status.titles, status.job.running]);
  if (force || key !== shown) await render(status);
  shown = key;
  return status;
}

export const showDrafts = () => load(true);

// 加入排隊並開始翻譯。book 是小說編號，chapters 是 [{no, title, text}]，title 和 url 是新小說的書名和來源網址
export async function addDrafts(book, chapters, canStart, { title, url }) {
  const added = await api.addDrafts(book, chapters, title, url);
  await showDrafts();
  if (canStart) await startQueue(false);
  return added;
}

export async function startQueue(retry) {
  await api.startDrafts(retry);
  watch();
}

// 翻譯時持續更新進度，並讓螢幕保持開啟
export const watch = () => hooks.guard(async () => {
  if (watching) return;
  watching = true;
  try {
    for (;;) {
      const { job, items } = await load(false);
      if (!job.running) {
        if ("error" in job) await hooks.onFinish(job, items);
        return;
      }
      const unfinished = items.filter((item) => item.state === "waiting" || item.state === "running").length;
      keepAwake(true);
      hooks.showProgress(job, items.find((item) => item.state === "running"), unfinished);
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  } finally {
    keepAwake(false);
    watching = false;
  }
})();
