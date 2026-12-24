// 匯入檔案前的確認畫面。之前匯出的書庫列出有哪些小說；其他檔案預設全部存成同一部，也可以依小說分開，一部一張清單
import { api } from "./api.js";
import { createBatch } from "./batch.js";
import { adoptPreferences } from "./backup.js";
import { $, element } from "./dom.js";
import { t } from "./i18n.js";
import { listPictures, removePictures } from "./pictures.js";
import { describeName, describeText, parseChapters } from "./split.js";

const REASONS = {
  title: "內文寫了這個書名。",
  names: "內文裡的人名和這一部相同，請確認。",
  file: "依檔名判斷，請確認。",
};

// 畫面上的每一張清單：{node, update(), getChosen(), store(選好的內容)}。getChosen() 有要修改的地方時回傳 null，沒有要存的時是空陣列
let groups = [];
let done = null; // 這次已經存入的：{place: 第一個存入的地方, chapters: 幾話, books: 匯入了幾部完整的小說}

const allText = ({ text, chapters }) => [text, ...chapters.map((chapter) => chapter.text)].join("\n");

// 判斷屬於同一部的檔案放在一起；都看不出來的也先放在一起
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

// 這次匯入的全部檔案存成同一部。parts 是依小說分開的結果，使用者需要時才用
function joinGroups(parts) {
  if (parts.length < 2) return parts;
  const sources = parts.flatMap((part) => part.sources.map((source) => ({ ...source, work: part.title || source.title || source.fileTitle })))
    .sort((a, b) => a.index - b.index);
  const [first] = [...parts].sort((a, b) => b.sources.length - a.sources.length);
  const isMost = first.sources.length * 2 > sources.length;
  const froms = new Set(sources.map(({ from }) => from));
  const from = froms.size === 1 ? describeName([...froms][0]).title : "";
  return [{ book: isMost ? first.book : "", reason: first.reason, title: from || (isMost ? first.title : ""), sources, parts }];
}

export async function openImport({ packs, texts }, hooks) {
  const sources = texts.map(({ name, title: written, chapters, before, pictures, from }) => {
    const { id, title } = describeText(before);
    return { name, from, chapters, pictures, text: before, id, title: describeName(written).title || title, written, fileTitle: describeName(name).title };
  });
  // 檔案選取的順序不一定照名稱，短篇和分章的檔案照名稱排才容易找
  sources.sort((a, b) => a.name.localeCompare(b.name, "zh-Hant", { numeric: true }));
  sources.forEach((source, index) => { source.index = index; });
  const found = await api.identifyBooks(sources.map((source) => ({ ...source, pictures: undefined, text: allText(source) })));
  done = { place: null, chapters: 0, books: 0 };
  for (const group of groups) group.node.remove();
  groups = [...packs.map((pack) => createPack(pack, hooks)), ...joinGroups(groupSources(sources, found)).map((group) => createGroup(group, hooks))];
  $("import-groups").replaceChildren(...groups.map((group) => group.node));
  $("import-all").onclick = hooks.guard(() => saveAll(hooks));
  await Promise.all(groups.map((group) => group.update()));
  showAll();
  $("import-result").hidden = false;
  $("import-result").scrollIntoView();
  hooks.toast(sources.length ? t("請確認要存進哪一部小說，再按「存入」。") : t("請選擇要匯入的小說，再按「匯入」。"));
}

function showAll() {
  $("import-result").hidden = !groups.length;
  $("import-all").hidden = groups.length < 2;
}

// 之前匯出的書庫，一部小說一列
function createPack({ id, name, books, hasExtras }, hooks) {
  const summary = element("h2");
  const all = element("input", { type: "checkbox", ariaLabel: t("全選／全不選"), title: t("全選／全不選") });
  const button = element("button", { type: "button", className: "primary" });
  const extras = element("input", { type: "checkbox", checked: true });
  const rows = books.map((book) => {
    const check = element("input", { type: "checkbox", checked: true, ariaLabel: t("匯入 {0}", book.title) });
    const state = !book.isKnown ? t("新增") : book.added ? t("書庫裡已經有，會加入 {0} 話", book.added) : t("書庫裡已經有，內容會合併");
    const list = element("details", {}, element("summary", { textContent: t("{0} 話", book.chapters.length) }),
      element("ul", {}, ...book.chapters.map((chapter) => element("li", { textContent: chapter.title }))));
    return { book, check, node: element("tr", {}, element("td", {}, check), element("td", {}, element("strong", { textContent: book.title }), element("small", { textContent: state }), list)) };
  });
  const chosen = () => rows.filter(({ check }) => check.checked).map(({ book }) => book);
  const update = () => {
    const count = chosen().length;
    all.checked = count === rows.length;
    all.indeterminate = count > 0 && count < rows.length;
    summary.textContent = t("找到 {0} 部小說，會匯入 {1} 部。", rows.length, count);
    button.textContent = t("匯入 {0} 部", count);
    button.disabled = !count;
  };
  all.onchange = () => {
    for (const { check } of rows) check.checked = all.checked;
    update();
  };
  for (const { check } of rows) check.onchange = update;
  const group = { update, getChosen: chosen };
  group.store = async (list) => {
    const preferences = await api.importPack(id, list.map(({ folder }) => folder), hasExtras && extras.checked);
    if (preferences) adoptPreferences(preferences);
    await hooks.refresh();
    done.books += list.length;
  };
  button.onclick = hooks.guard(() => saveOne(group, chosen(), hooks));
  group.node = element("section", { className: "card import-pack" }, element("p", { className: "hint", textContent: name }), summary,
    element("div", { className: "batch-list" }, element("table", {},
      element("thead", {}, element("tr", {}, element("th", {}, all), element("th", { textContent: t("書名") }))),
      element("tbody", {}, ...rows.map(({ node }) => node)))));
  if (hasExtras) group.node.append(element("label", { className: "check" }, extras, element("span", { textContent: t("連同閱讀設定、字型和還沒存入的譯文") })));
  group.node.append(button);
  return group;
}

function createGroup({ book, reason, title, sources, parts }, hooks) {
  const select = element("select", { ariaLabel: t("存進哪一部小說") });
  const name = element("input", { value: title, placeholder: t("輸入新小說的書名"), ariaLabel: t("書名") });
  const back = element("button", { type: "button", textContent: t("改選書庫裡的") });
  const why = element("p", { className: "hint", textContent: book ? t(REASONS[reason]) : parts ? t("全部的檔案會存進同一部小說，請填寫書名，或選擇書庫裡的小說。") : t("書庫裡沒有找到這一部，請選擇小說或填寫書名。") });
  const files = element("details", { className: "import-files" },
    element("summary", { textContent: t("{0} 個檔案", sources.length) }),
    element("ul", {}, ...sources.map((source) => element("li", { textContent: `${source.name}：${removePictures(allText(source)).trim().slice(0, 200).replace(/\s+/g, " ").slice(0, 60)}…` }))));
  const split = element("button", { type: "button", textContent: parts ? t("依小說分開成 {0} 部", parts.length) : t("這些不是同一部，分開處理"), hidden: sources.length < 2 });
  const { chapters, notes } = parseChapters(sources.map((source) => ({ ...source, title: source.written })));
  // 都沒有寫話數時（例如短篇），接在那部小說已經有的後面
  if (chapters.every((chapter) => chapter.number === null && !chapter.volume)) for (const chapter of chapters) chapter.isUnnumbered = true;
  const group = {};
  const chooser = element("div", { className: "import-target" }, element("strong", { textContent: t("存進哪一部小說") }), select, name, back, why);
  const batch = createBatch({ onSave: hooks.guard((chosen) => saveOne(group, chosen, hooks)), target: chooser });
  group.getChosen = batch.getChapters;
  group.store = async (chosen) => {
    const problem = group.askTitle();
    if (problem) throw new Error(problem);
    const used = new Set(listPictures(chosen.map((chapter) => chapter.text).join("\n")));
    const pictures = sources.flatMap((source) => source.pictures).filter(([file]) => used.has(file));
    const place = await hooks.save({ ...group.target(), chapters: chosen, pictures });
    done.place ??= place;
    done.chapters += new Set(chosen.map((chapter) => chapter.no)).size;
  };

  // 選了「新增小說」時，選單原地換成書名欄位
  const fill = () => {
    const chosen = group.isFilled ? select.value : book || "new";
    const books = hooks.books();
    select.replaceChildren(
      element("option", { value: "", textContent: t("請選擇小說"), disabled: true, hidden: true }),
      element("option", { value: "new", textContent: t("新增小說…") }),
      ...books.map(({ id, title: text }) => element("option", { value: id, textContent: text })));
    select.value = !chosen || books.some(({ id }) => id === chosen) ? chosen : "new";
    group.isFilled = true;
    const isNew = select.value === "new";
    select.hidden = isNew;
    name.hidden = !isNew;
    back.hidden = !isNew || !books.length;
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
    if (!select.value) {
      select.focus();
      return t("請選擇小說");
    }
    if (select.value !== "new" || name.value.trim()) return "";
    name.focus();
    return t("請填寫新小說的書名。");
  };
  select.onchange = hooks.guard(async () => {
    why.hidden = true;
    await group.update();
    if (select.value === "new") name.focus();
  });
  back.onclick = hooks.guard(async () => {
    select.value = "";
    await group.update();
    select.focus();
  });
  split.onclick = hooks.guard(async () => {
    const separate = (parts ?? sources.map((source) => ({ book, reason, title: source.title || source.fileTitle, sources: [source] })))
      .map((part) => createGroup(part, hooks));
    groups.splice(groups.indexOf(group), 1, ...separate);
    group.node.replaceWith(...separate.map((part) => part.node));
    await Promise.all(separate.map((part) => part.update()));
    showAll();
  });
  group.node = element("section", { className: "card import-group" }, element("div", { className: "import-head" }, files, split), batch.node);
  if (!chapters.length) group.node.append(element("p", { className: "problem", textContent: t("貼上的內容或檔案裡沒有找到內文。") }));
  return group;
}

async function store(group, chosen) {
  await group.store(chosen);
  groups.splice(groups.indexOf(group), 1);
  group.node.remove();
  showAll();
  await Promise.all(groups.map((other) => other.update())); // 剩下的可能要存進剛新增的小說
}

async function saveOne(group, chosen, hooks) {
  await store(group, chosen);
  if (groups.length) hooks.toast(t("已經存入，下面還有其他的。"));
  else await hooks.finish(done);
}

async function saveAll(hooks) {
  let isSaved = false;
  $("import-all").disabled = true;
  try {
    for (const group of [...groups]) {
      const chosen = group.getChosen();
      if (!chosen) {
        group.node.scrollIntoView();
        throw new Error(t("有些話數或標題需要修改，也可以取消勾選不要的章節。"));
      }
      if (!chosen.length) continue; // 全部都已經存過，或沒有勾選
      await store(group, chosen);
      isSaved = true;
    }
  } finally {
    $("import-all").disabled = false;
  }
  if (isSaved) await hooks.finish(done);
}
