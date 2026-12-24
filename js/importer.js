// 匯入現成的文本：判斷每個檔案是哪一部小說，一部一張清單，確認後存入
import { api } from "./api.js";
import { createBatch } from "./batch.js";
import { $, element } from "./dom.js";
import { t } from "./i18n.js";
import { describeName, describeText, parseChapters } from "./split.js";

const REASONS = {
  title: "內文寫了這個書名。",
  names: "內文裡的人名和這一部相同，請確認。",
  file: "依檔名判斷，請確認。",
};

let groups = [];

// 屬於同一部的檔案放在一起；都看不出來的也先放在一起，可以再分開
function groupSources(sources, found) {
  const byBook = new Map();
  sources.forEach((source, i) => {
    const { book, reason } = found[i];
    const title = source.title || source.fileTitle;
    const key = book || `new ${title}`;
    if (!byBook.has(key)) byBook.set(key, { book, reason, title, sources: [] });
    byBook.get(key).sources.push(source);
  });
  return [...byBook.values()];
}

export async function openImport(texts, hooks) {
  const sources = texts.map(({ name, text }) => {
    const { id, title } = describeText(text);
    return { name, text, id, title, fileTitle: describeName(name).title };
  });
  const found = await api.identifyBooks(sources);
  for (const group of groups) group.node.remove();
  groups = groupSources(sources, found).map((group) => createGroup(group, hooks));
  $("import-groups").replaceChildren(...groups.map((group) => group.node));
  $("import-all").onclick = hooks.guard(() => saveAll(hooks));
  await Promise.all(groups.map((group) => group.update()));
  showAll();
  $("import-result").hidden = false;
  $("import-result").scrollIntoView();
  hooks.toast(t("請確認要存進哪一部小說，再按「存入」。"));
}

function showAll() {
  $("import-result").hidden = !groups.length;
  $("import-all").hidden = groups.length < 2;
}

function createGroup({ book, reason, title, sources }, hooks) {
  const select = element("select", { ariaLabel: t("存進哪一部小說") });
  const name = element("input", { value: title, placeholder: t("書名"), ariaLabel: t("書名") });
  const why = element("p", { className: "hint", textContent: book ? t(REASONS[reason]) : t("書庫裡沒有找到這一部，請選擇小說或填寫書名。") });
  const files = element("details", { className: "import-files" },
    element("summary", { textContent: t("{0} 個檔案", sources.length) }),
    element("ul", {}, ...sources.map((source) => element("li", { textContent: `${source.name}：${source.text.trim().replace(/\s+/g, " ").slice(0, 60)}…` }))));
  const split = element("button", { type: "button", textContent: t("這些不是同一部，分開處理"), hidden: sources.length < 2 });
  const { chapters, notes } = parseChapters(sources);
  const group = { chapters };
  const batch = createBatch({ onSave: hooks.guard((chosen) => save(group, chosen, hooks)) });
  group.getChapters = batch.getChapters;

  const fill = () => {
    const chosen = group.isFilled ? select.value : book;
    select.replaceChildren(element("option", { value: "new", textContent: t("新增小說…") }),
      ...hooks.books().map(({ id, title: text }) => element("option", { value: id, textContent: text })));
    select.value = hooks.books().some(({ id }) => id === chosen) ? chosen : "new";
    group.isFilled = true;
    name.hidden = select.value !== "new";
  };
  group.update = async () => {
    fill();
    batch.show(chapters, await hooks.readTarget(select.value === "new" ? "" : select.value), notes);
  };
  // 新的書名和書庫裡的相同時，存進同一部
  group.target = () => {
    if (select.value !== "new") return { book: select.value, book_title: "" };
    const same = hooks.books().find((item) => item.title === name.value.trim());
    return { book: same?.id ?? "", book_title: name.value };
  };
  group.askTitle = () => {
    if (select.value !== "new" || name.value.trim()) return false;
    name.focus();
    return true;
  };
  select.onchange = hooks.guard(async () => {
    why.hidden = true;
    await group.update();
  });
  split.onclick = hooks.guard(async () => {
    const parts = sources.map((source) => createGroup({ book, reason, title: source.title || source.fileTitle, sources: [source] }, hooks));
    groups.splice(groups.indexOf(group), 1, ...parts);
    group.node.replaceWith(...parts.map((part) => part.node));
    await Promise.all(parts.map((part) => part.update()));
    showAll();
  });
  group.node = element("section", { className: "card import-group" }, element("label", {}, t("存進哪一部小說"), select), name, why, files, split, batch.node);
  if (!chapters.length) group.node.append(element("p", { className: "problem", textContent: t("貼上的內容或檔案裡沒有找到內文。") }));
  return group;
}

async function store(group, chapters, hooks) {
  if (group.askTitle()) throw new Error(t("請填寫新小說的書名。"));
  const saved = await hooks.save({ ...group.target(), chapters });
  groups.splice(groups.indexOf(group), 1);
  group.node.remove();
  showAll();
  await Promise.all(groups.map((other) => other.update())); // 剩下的可能要存進剛新增的小說
  return { saved, count: new Set(chapters.map((chapter) => chapter.no)).size };
}

async function save(group, chapters, hooks) {
  const { saved, count } = await store(group, chapters, hooks);
  if (groups.length) hooks.toast(t("已存入 {0} 話。", count));
  else await hooks.finish(saved, count);
}

async function saveAll(hooks) {
  let first = null;
  let total = 0;
  $("import-all").disabled = true;
  try {
    for (const group of [...groups]) {
      const chapters = group.getChapters();
      if (!chapters) {
        group.node.scrollIntoView();
        throw new Error(t("有些話數或標題需要修改，也可以取消勾選不要的章節。"));
      }
      if (!chapters.length) continue; // 全部都已經存過，或沒有勾選
      const { saved, count } = await store(group, chapters, hooks);
      first ??= saved;
      total += count;
    }
  } finally {
    $("import-all").disabled = false;
  }
  if (first) await hooks.finish(first, total);
}
