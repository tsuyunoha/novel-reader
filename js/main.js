import { locale, t, translateMessage } from "./i18n.js";
import { api } from "./api.js";
import { showDownload, startApp } from "./app.js";
import { askExport, removeBook, showBackup, showReminder, startBackup } from "./backup.js";
import { $, element } from "./dom.js";
import { isNarrow } from "./device.js";
import { createBatch } from "./batch.js";
import { openImport } from "./importer.js";
import { keepChinese } from "./bilingual.js";
import { addDrafts, showDrafts, startDrafts, startQueue } from "./drafts.js";
import { adoptLastPlace, forgetPlaces, loadLastPlace, rememberPlace, restorePlace, saveLastPlace, startKeys, stopMoving } from "./keys.js";
import { describeUses, reloadTerms, showGlossary, startGlossary } from "./glossary.js";
import { isToChinese, showLanguages, startLanguages } from "./languages.js";
import { addEvidence, changesManual, describeMoves, guessedChapters, planMoves, showNumbers } from "./numbers.js";
import { readClipboard, watchPaste } from "./paste.js";
import { contentsUrl, ncodeOf, siteUrl } from "./links.js";
import { readPicture } from "./pictures.js";
import { showPreferences, startPreferences } from "./preferences.js";
import { parseChapters, readFiles, VOLUME_SIZE, volumePlace } from "./split.js";
import { startShare } from "./share.js";
import { startSync } from "./sync.js";
import { countContents, neededPages, pageLinks } from "./toc.js";
import { languageOf } from "./detect.js";
import { fitsBook, hasVolumes, isExtra, numberContents, placeLabel } from "./volumes.js";
import { startSwipe } from "./swipe.js";
import { showUsage, startUsage } from "./usage.js";

const manageViews = ["backup", "import", "paste", "add", "help", "download", "about"];
const SUPPORT_URL = ""; // 贊助平台的網址，填好後「關於」才會出現贊助的區塊
const views = [...manageViews, "read", "glossary", "numbers"];
let state = { books: [], settings: null, usage: null };
let lastBook = "";

// 錯誤和需要處理的提示：留著，直到使用者關閉或換頁
function say(text, isError = false, detail = "") {
  $("message-text").textContent = text;
  $("message-model").textContent = "";
  $("message-switched").textContent = "";
  $("cancel").hidden = true;
  $("close-message").hidden = false;
  $("message").classList.toggle("error", isError);
  $("message").hidden = !text;
  $("copy-error").hidden = !isError;
  $("copy-error").textContent = t("複製錯誤內容");
  $("copy-error").onclick = async () => {
    await navigator.clipboard.writeText([
      t("Ho-Kua-Book 的錯誤：{0}", text), t("時間：{0}", new Date().toLocaleString(locale)),
      t("畫面：{0}", location.hash || "#backup"), t("瀏覽器：{0}", navigator.userAgent), detail,
    ].filter(Boolean).join("\n"));
    $("copy-error").textContent = t("已複製");
  };
}

$("support").hidden = !SUPPORT_URL;
$("support-link").href = SUPPORT_URL;
for (const link of document.querySelectorAll("#view-about a")) link.onclick = askLeave;
$("close-message").onclick = () => say("");
$("copy-url").onclick = async () => {
  await navigator.clipboard.writeText($("download-url").href);
  toast(t("已複製"));
};

// 完成的提示：5 秒後自動消失
let toastTimer;
function toast(text) {
  $("toast").textContent = text;
  $("toast").classList.add("shown");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("toast").classList.remove("shown"), 5000);
}

// 執行可能失敗的動作，失敗時把原因顯示出來
const guard = (action) => async (event) => {
  try {
    await action(event);
  } catch (error) {
    say(error.message, true, error.detail);
  }
};

const showUnexpected = (error) => say(t("頁面發生未預期的錯誤，請重新整理後再試。"), true, error?.stack ?? String(error));
addEventListener("error", (event) => showUnexpected(event.error ?? event.message));
addEventListener("unhandledrejection", (event) => showUnexpected(event.reason));

const findBook = (id) => state.books.find((book) => book.id === id);

let reading = loadLastPlace(); // 正在讀或最後讀的是哪一話，例如 n1234ab/2

// 書架

let shownBook = null;
let openBooks = new Set(); // 書庫裡展開的小說

async function refresh() {
  state = await api.readState();
  showUsage(state.usage);
  await showReminder();
  const [, currentBook, currentNo] = location.hash.match(/^#([nx]\d\w*)\/(\d+)$/) ?? [];
  // 只展開正在閱讀的那一部。更新畫面時，使用者自己展開或收起的維持原樣
  const readingBook = currentBook ?? reading.split("/")[0];
  if (readingBook !== shownBook) openBooks = new Set([readingBook]);
  shownBook = readingBook;
  $("books").replaceChildren(...state.books.map((book) => {
    const volumes = Map.groupBy(book.chapters, (chapter) => volumePlace(chapter)?.volume);
    const isPlaced = hasVolumes(book.chapters);
    const labelOf = (chapter) => (isPlaced ? placeLabel(chapter, volumes.get(volumePlace(chapter)?.volume).length < 2) : chapter.no);
    const list = book.chapters.map((chapter) => {
      const link = element("a", { className: "chapter", href: `#${book.id}/${chapter.no}` },
        element("span", { className: "chapter-no", textContent: labelOf(chapter) }), element("span", { textContent: chapter.title }),
        ...(chapter.versions.length ? [element("small", { textContent: t("{0} 版", chapter.versions.length + 1), title: t("有好幾個版本，打開後可以切換") })] : []));
      if (book.id === currentBook && chapter.no === Number(currentNo)) link.setAttribute("aria-current", "page");
      return link;
    });
    const tools = element("div", { className: "book-tools" },
      element("a", { href: `#glossary/${book.id}`, textContent: t("名詞對照表") }),
      element("a", { href: `#numbers/${book.id}`, textContent: t("更正話數") }),
      contentsUrl(book.url)
        ? element("a", { href: contentsUrl(book.url), target: "_blank", rel: "noreferrer", textContent: t("來源 ↗"), title: t("打開原網站。要更換時，按「更正話數」修改網址"), onclick: askLeave })
        : element("a", { href: `#numbers/${book.id}`, textContent: t("設定來源"), title: t("還沒有設定來源網址") }),
      element("button", { type: "button", textContent: t("匯出"), onclick: () => askExport(book) }),
      element("button", { type: "button", textContent: t("刪除"), onclick: guard(() => remove(book)) }));
    const onclick = () => { if (openBooks.has(book.id)) openBooks.delete(book.id); else openBooks.add(book.id); };
    return element("details", { className: "book", open: openBooks.has(book.id) },
      element("summary", { onclick, title: t("{0}／{1}\n書名來源：{2}", book.original_title, book.author, translateMessage(book.source)) },
        element("span", { className: "book-icon", ariaHidden: "true" }),
        element("span", { textContent: book.title }),
        element("small", { textContent: t("{0} 話", book.chapters.length) })),
      tools, element("div", { className: "chapters" }, ...list));
  }));
  // 章節很多時，讓目前這一話留在看得到的位置
  $("books").querySelector("[aria-current]")?.scrollIntoView({ block: "nearest" });
  if (!state.books.length) $("books").append(element("p", { className: "hint", textContent: t("書庫還是空的。") }));
}

async function remove(book) {
  if (!await removeBook(book)) return;
  // 正在看的就是這一部時，換到別的畫面
  if (location.hash.slice(1).split("/").includes(book.id)) {
    $("view-read").hidden = true; // 不要再記住讀到哪裡
    history.replaceState(null, "", "#backup");
  }
  await route();
  toast(t("已刪除《{0}》。", book.title));
}

// 閱讀

function showModel(model) {
  // 用過輕量模型時，存檔的模型名稱會附上「品質可能較低」
  const isLow = model.includes("品質可能較低");
  const names = model.replace(/（輕量模型，品質可能較低）/g, "");
  $("read-model").classList.toggle("low", isLow);
  $("read-model").hidden = !model;
  $("read-model").textContent = isLow
    ? t("⚠ 這一話用到較低階的輕量模型：{0}。翻譯品質可能較低，重新複製原文再貼上，就可以重翻。", names)
    : model === "自行貼上" ? t("自行貼上的譯文") : t("使用 {0} 模型翻譯", names);
}

function showVersions(id, no, chapter, version) {
  $("read-versions").hidden = !chapter.versions.length;
  $("version").replaceChildren(
    element("option", { value: "", textContent: t("目前的版本") }),
    ...chapter.versions.map((item) => {
      const [, month, day, hour, minute] = item.id.match(/^\d{4}(\d\d)(\d\d)-(\d\d)(\d\d)/);
      const model = translateMessage(item.model.replace(/（.*?）/g, ""));
      return element("option", { value: item.id, textContent: t("舊版本：{0}（{1}/{2} {3}:{4} 被取代）", model, month, day, hour, minute) });
    }));
  $("version").value = version;
  $("version").onchange = guard(async () => {
    const position = main.scrollTop; // 留在同一個位置，方便比較
    $("version").blur(); // 之後的方向鍵才會用來閱讀
    await showChapter(id, no, $("version").value);
    main.scrollTop = position;
  });
  $("restore-version").hidden = $("delete-version").hidden = !version;
  const change = (action, message) => guard(async () => {
    if (action === "delete" && !confirm(t("要刪除這個舊版本嗎？刪除後無法復原。"))) return;
    await api.changeVersion(id, no, version, action);
    await route();
    toast(message);
  });
  $("restore-version").onclick = change("restore", t("已改用這一版，原本的版本也留著。"));
  $("delete-version").onclick = change("delete", t("已刪除舊版本。"));
}

// 圖片的位置先依尺寸留好，讀取完成時內文才不會跳動
function createPicture({ name, width, height }) {
  const node = element("figure", {}, element("img", { alt: t("插圖") }));
  node.dataset.picture = name;
  node.style.setProperty("--width", width);
  node.style.setProperty("--height", height);
  return node;
}

let pictureUrls = [];
async function showPictures(isNew = true) {
  if (isNew) {
    pictureUrls.forEach(URL.revokeObjectURL);
    pictureUrls = [];
  }
  for (const node of $("read-body").querySelectorAll("figure")) {
    const image = node.querySelector("img");
    if (image.src) continue;
    const content = await api.readPicture(node.dataset.picture);
    if (!node.isConnected) return; // 已經換到別的章節
    node.classList.toggle("missing", !content);
    node.title = content ? "" : t("這張圖片還沒有下載，同步完成後就會顯示。");
    if (!content) continue;
    image.src = URL.createObjectURL(content);
    pictureUrls.push(image.src);
  }
}

async function showChapter(id, no, version = "") {
  const chapter = await api.readChapter(id, no, version);
  const book = findBook(id);
  $("read-book").textContent = book.title;
  $("read-title").textContent = chapter.title;
  $("read-title").lang = $("read-body").lang = languageOf(chapter.lines.filter((line) => !readPicture(line)).join(""));
  $("read-source").hidden = !/^https:/.test(chapter.url);
  $("read-source").href = chapter.url;
  showModel(chapter.model);
  showVersions(id, no, chapter, version);
  lastBook = id;
  let note = false;
  $("read-body").replaceChildren(...chapter.lines.map((line) => {
    if (line.startsWith("## ")) {
      note = line !== "## 本文";
      return element("h2", { textContent: note ? t(line.slice(3)) : "＊" });
    }
    const picture = readPicture(line);
    if (picture) return createPicture(picture);
    const p = element("p", { textContent: line.trim() });
    p.classList.toggle("space", !line.trim());
    p.classList.toggle("speech", /^[「『（]/.test(line.trim()));
    p.classList.toggle("note", note);
    return p;
  }));
  showPictures();
  const index = book.chapters.findIndex((item) => item.no === no);
  for (const [name, target] of [["previous", book.chapters[index - 1]], ["next", book.chapters[index + 1]]]) {
    $(name).hidden = !target;
    if (target) $(name).href = `#${id}/${target.no}`;
  }
  const hasNumber = chapter.title.startsWith("第") || (hasVolumes(book.chapters) && (no > VOLUME_SIZE || isExtra({ no, title: chapter.title })));
  $("where").replaceChildren(book.title, "\n", hasNumber ? "" : t("第 {0} 話", no), hasNumber ? "" : "　", chapter.title);
  hideWhere();
}

const main = document.querySelector("main");
const hideWhere = () => $("where").classList.remove("shown");
let lastTop = 0;
let whereTimer;

let saveTimer;
const savePlace = () => { if (!$("view-read").hidden) saveLastPlace(reading); };

main.addEventListener("scroll", () => {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(savePlace, 500);
  const movedUp = main.scrollTop < lastTop;
  // 手機的畫面小，往下讀時先收起按鈕，往上捲就會出現
  $("toggle-nav").classList.toggle("away", !$("view-read").hidden && !movedUp && main.scrollTop > 150);
  lastTop = main.scrollTop;
  clearTimeout(whereTimer);
  // 捲到最上面時已經看得到標題
  if ($("view-read").hidden || !movedUp || main.scrollTop < 150) return hideWhere();
  $("where").classList.add("shown");
  whereTimer = setTimeout(hideWhere, 1500);
});

// 更正話數

async function moveChapters(id, moves) {
  await api.moveChapters(id, moves);
  forgetPlaces();
  // 正在看的那一話如果換了話數，網址也要跟著換
  const [, book, no] = location.hash.match(/^#([nx]\d\w*)\/(\d+)$/) ?? [];
  const moved = book === id && moves.find((move) => move.no === Number(no) && !move.version);
  if (moved) history.replaceState(null, "", `#${id}/${moved.to}`);
  await refresh();
}

// 依目前知道的資料更正書庫裡的話數，回傳更正了哪些
async function fixNumbers(id) {
  const { toc } = await readTarget(id);
  const moves = planMoves(findBook(id), toc);
  if (moves.length) await moveChapters(id, moves);
  return moves;
}

async function showNumbersView(id) {
  const { toc } = await readTarget(id);
  $("toc-url").value = findBook(id).url;
  const readMoves = showNumbers(findBook(id), toc, guard(async (chapter) => {
    if (!confirm(t("要刪除「{0}」嗎？舊版本也會一起刪除，刪除後無法復原。", chapter.title))) return;
    await api.removeChapter(id, chapter.no);
    if (findBook(id).chapters.length === 1) return go("#backup");
    await route();
    toast(t("已刪除。"));
  }));
  $("save-numbers").onclick = guard(async () => {
    await moveChapters(id, readMoves());
    await route();
    const { toc: known } = await readTarget(id);
    const wrong = planMoves(findBook(id), known);
    if (changesManual(findBook(id), wrong)) return showTocDialog(id, wrong); // 馬上提醒改錯了，由使用者決定
    if (wrong.length) await moveChapters(id, wrong);
    await route();
    toast(t("已更正話數。"));
  });
}

const numbersBook = () => location.hash.match(/^#numbers\/(.+)$/)?.[1];

// 確認網址或目錄是這部小說的，還沒對應到原網站的就對應過去。回傳作品編號，使用者取消時回傳空字串。
// 已經對應好的，只有在網址欄填寫別的網址時才更換，避免貼錯目錄就換掉
async function linkBook(id, ncode, canChange = false) {
  if (id === ncode) return ncode;
  if (id.startsWith("n") && !canChange) throw new Error(t("這是另一部小說的網址或目錄。要更換原文時，請修改「更正話數」裡的網址。"));
  const { title } = await api.readToc(ncode);
  if (!title) throw new Error(t("「小説家になろう」的 API 沒有回應這部小說，請確認網址，或稍後再試。"));
  const question = id.startsWith("n")
    ? t("要把《{0}》的原文換成原網站的《{1}》嗎？\n\n譯文都會保留，話數要用新的目錄重新對照。", findBook(id).title, title)
    : t("要把《{0}》對應到原網站的《{1}》嗎？", findBook(id).title, title);
  if (!confirm(question)) {
    if (numbersBook() === id) $("toc-url").value = findBook(id).url;
    return "";
  }
  await api.linkBook(id, ncode);
  if (location.hash.includes(id)) history.replaceState(null, "", location.hash.replace(id, ncode));
  await route();
  return ncode;
}

async function checkUrl(url) {
  const id = numbersBook();
  const ncode = ncodeOf(url);
  if (ncode && ncode !== id) {
    const linked = await linkBook(id, ncode, true);
    if (linked) await refreshNumbers(linked, true);
    return;
  }
  await saveUrl(id, url);
  await refreshNumbers(id, true);
}

// 打開外面的網頁之前先問，避免不小心按到就離開 App
function askLeave(event) {
  if (!confirm(t("要離開閱讀器，用瀏覽器打開網頁嗎？\n{0}", event.currentTarget.hostname))) event.preventDefault();
}

// 存入來源網址，回傳有沒有改變
async function saveUrl(id, text) {
  const url = contentsUrl(text);
  if (text && !url) throw new Error(t("來源網址不正確，請重新複製網址列的網址。"));
  if (url === findBook(id).url) {
    if (numbersBook() === id) $("toc-url").value = url;
    return false;
  }
  await api.setUrl(id, url);
  await route();
  toast(!url ? t("已拿掉來源網址。") : url === text ? t("已存入來源網址。") : t("已存入來源網址，並換成小說的目錄頁。"));
  return true;
}

$("numbers-form").onsubmit = guard((event) => {
  event.preventDefault();
  return checkUrl($("toc-url").value.trim());
});
$("toc-url").oninput = (event) => {
  if (event.inputType === "insertFromPaste") $("numbers-form").requestSubmit();
};

// 一鍵刷新：能更正的直接更正。還有依標題推算的章節時，才說明貼哪一頁目錄可以確定。
// isAsked 是使用者按了按鈕，每次都打開可以貼上目錄的視窗
async function refreshNumbers(id, isAsked = false) {
  const fixed = await fixNumbers(id);
  if (fixed.length) await route();
  const { toc } = await readTarget(id);
  const isLinked = id.startsWith("n");
  const pages = isLinked ? neededPages(guessedChapters(findBook(id), toc).map(({ no }) => no), toc.episodes, toc.total) : [];
  if (!isAsked && (isLinked ? !pages.length : findBook(id).url)) {
    $("toc-dialog").close();
    return toast(fixed.length ? describeMoves(fixed) : t("話數都排好了。"));
  }
  showTocDialog(id, [], pages, toc.total, fixed.length ? describeMoves(fixed) : "");
}

// moves 是和原網站不符、要由使用者決定的話數；pages 是還沒貼過的目錄頁
function showTocDialog(id, moves, pages = [], total = null, note = "") {
  const book = findBook(id);
  const isLinked = id.startsWith("n");
  $("toc-dialog").dataset.book = id;
  $("toc-title").textContent = moves.length ? t("有些話數和原網站不符") : t("話數已經排好了");

  const titleOf = ({ no, version }) => {
    const chapter = book.chapters.find((item) => item.no === no);
    return version ? t("{0}（舊版本）", chapter.versions.find((item) => item.id === version).title) : chapter.title;
  };
  $("toc-changes").hidden = !moves.length;
  $("toc-moves").replaceChildren(...moves.map((move) => element("li", { textContent: t("第 {0} 話 → 第 {1} 話：{2}", move.no, move.to, titleOf(move)) })));
  $("toc-fix").onclick = guard(async () => {
    $("toc-dialog").close();
    await moveChapters(id, moves);
    await route();
    toast(describeMoves(moves));
  });
  $("toc-keep").hidden = !moves.length;
  $("toc-keep").onclick = guard(async () => {
    $("toc-dialog").close();
    await api.keepNumbers(id, [...new Set(moves.map(({ no }) => no))]);
    await route();
    toast(t("已保留您填的話數。"));
  });

  const { url } = book;
  $("toc-text").textContent = moves.length ? "" : note + (isLinked && !pages.length || !isLinked && url
    ? t("原網站有新的章節，或想重新對照時，打開目錄頁，全選、複製，再貼到下面的框。")
    : isLinked
    ? t("有些話是依標題推算的，不影響閱讀順序。想和原網站{0}完全一致時，再打開下面的目錄頁。", total ? t("（共 {0} 話）", total) : "")
    : t("《{0}》還沒有設定來源網址，所以依標題的順序排列。想和原網站一致時，請打開這部小說的目錄頁。", book.title));
  $("toc-pages").replaceChildren(...(pages.length ? pageLinks(id, pages, total)
    : contentsUrl(url) ? [element("a", { className: "button", href: contentsUrl(url), target: "_blank", rel: "noreferrer", textContent: t("打開目錄頁 ↗") })] : []));
  $("toc-how").hidden = moves.length > 0;
  $("toc-error").textContent = "";
  $("toc-manual").hidden = moves.length > 0;
  $("toc-manual").href = `#numbers/${id}`;
  $("toast").classList.remove("shown"); // 前一次的「話數都排好了」已經不對了
  if (!$("toc-dialog").open) $("toc-dialog").showModal();
}

$("toc-close").onclick = $("toc-manual").onclick = () => $("toc-dialog").close();

// 貼上的只有一行網址
const isUrl = (text) => /^https?:\/\/\S+$/.test(text.trim());

// 書庫和貼上的目錄都分成一卷一卷，就照目錄排各卷
const hasVolumeContents = (id, contents) => hasVolumes(findBook(id).chapters) && numberContents(contents).length > 0;
// 「成為小說家吧」的小說用原網站的話數，只有分卷的目錄能用
const canUseContents = (id, contents) => contents?.length > 0 && (!id.startsWith("n") || hasVolumeContents(id, contents));

// 貼上其他網站的目錄頁
async function pasteContents(id, contents) {
  const book = findBook(id);
  const isVolumes = hasVolumeContents(id, contents);
  const episodes = isVolumes ? null : countContents(contents.map(({ title }) => title), book.chapters);
  if (isVolumes ? !fitsBook(book, numberContents(contents)) : !episodes) throw new Error(t("這個目錄和書庫裡的章節對不上，請確認是同一部小說。"));
  await api.saveVolumes(id, isVolumes ? contents : []);
  if (!isVolumes) await api.saveToc(id, episodes);
  const fixed = await fixNumbers(id);
  $("toc-dialog").close();
  await route();
  toast(fixed.length ? describeMoves(fixed) : t("話數都排好了。"));
}

// 在視窗裡貼上目錄或網址
async function pasteInDialog(clipboard) {
  try {
    const { toc, text, contents } = readClipboard(await clipboard);
    if (!toc && canUseContents($("toc-dialog").dataset.book, contents)) return await pasteContents($("toc-dialog").dataset.book, contents);
    if (!toc && isUrl(text) && !ncodeOf(text.trim())) {
      await saveUrl($("toc-dialog").dataset.book, text.trim());
      return $("toc-dialog").close();
    }
    const pasted = toc?.ncode ?? (isUrl(text) && ncodeOf(text.trim()));
    if (!pasted) throw new Error(t("這不是目錄頁，請在小說的目錄頁全選、複製。"));
    const id = await linkBook($("toc-dialog").dataset.book, pasted);
    if (!id) return;
    if (toc) await api.saveToc(id, toc.episodes);
    await route();
    await refreshNumbers(id);
  } catch (error) {
    $("toc-error").textContent = error.message; // 視窗蓋住了上方的提示，所以寫在視窗裡
  }
}

// 設定

function showAi() {
  const { name, model } = state.settings.providers[state.settings.provider];
  $("ai-current").textContent = `${name}　${model}`;
}

// 展開時才填入，正在填寫時換頁或重新整理清單就不會清掉
$("ai-settings").ontoggle = () => { if ($("ai-settings").open) showSettings(); };

function showSettings() {
  const { provider, providers } = state.settings;
  $("provider").replaceChildren(...Object.entries(providers).map(([id, item]) =>
    element("option", { value: id, textContent: item.name, selected: id === provider })));
  $("provider").onchange = () => {
    const item = providers[$("provider").value];
    $("model").value = item.model;
    $("key").value = "";
    $("key").placeholder = item.has_key ? t("已儲存，要更換才需要填") : t("尚未填寫");
    const isGemini = $("provider").value === "gemini";
    $("key-guide").hidden = !isGemini;
    $("model").setAttribute("list", isGemini ? "models" : "");
  };
  $("provider").onchange();
}

async function saveSettings(settings) {
  const warning = await api.saveSettings(settings);
  await route();
  if (warning) say(translateMessage(warning));
  else toast(settings.key ? t("金鑰可以使用，已儲存。") : t("已儲存。"));
  // 填金鑰之前就貼上的內容，接著開始翻譯
  const { items, job } = await showDrafts();
  if (settings.key && !job.running && items.some((item) => item.state === "waiting")) await startQueue(false);
}

$("settings-form").onsubmit = guard(async (event) => {
  event.preventDefault();
  await saveSettings({ provider: $("provider").value, model: $("model").value, key: $("key").value });
  $("ai-settings").open = false;
});

// 第一次使用的步驟：存入第一話之後就不再顯示

for (const place of document.querySelectorAll(".key-steps")) place.append($("key-steps").content.cloneNode(true));

function showGuide() {
  $("guide").hidden = hasKey() && (state.books.length > 0 || !$("queue").hidden || $("done").children.length > 0);
  $("guide-key").classList.toggle("done", hasKey());
  $("guide-key-done").hidden = !hasKey();
  $("guide-form").hidden = hasKey();
}

$("guide-form").onsubmit = async (event) => {
  event.preventDefault();
  $("guide-error").textContent = t("檢查中…");
  try {
    await saveSettings({ provider: "gemini", model: "", key: $("guide-input").value });
    $("guide-error").textContent = "";
    $("guide-input").value = "";
  } catch (error) {
    $("guide-error").textContent = error.message;
  }
};

// 貼上

watchPaste(guard(async (clipboard) => {
  if ($("toc-dialog").open) return pasteInDialog(clipboard);
  const chapter = readClipboard(await clipboard);
  if (chapter.toc) return pasteToc(chapter.toc);
  if (!$("view-numbers").hidden && canUseContents(numbersBook(), chapter.contents)) return pasteContents(numbersBook(), chapter.contents);
  if (!$("view-numbers").hidden) return checkUrl(chapter.text.trim());
  if (isUrl(chapter.text)) {
    const ncode = ncodeOf(chapter.text.trim());
    if (findBook(ncode)) return refreshNumbers(ncode);
    throw new Error(t("這裡只有網址。網站規定不能由程式讀取網頁，請打開那一頁，全選、複製後再貼上。"));
  }
  if (!chapter.text.trim()) throw new Error(t("剪貼簿裡沒有文字，請重新複製小說網頁。"));
  if (!$("view-paste").hidden) return pasteTranslated(chapter);
  if ($("view-add").hidden) await go("#add");
  if (!chapter.url) return openOriginals([{ name: chapter.title, text: chapter.text }]);
  // 網頁寫明是哪部小說的第幾話，直接開始翻譯
  const no = Number(chapter.url.match(/\/(\d+)\/$/)?.[1]) || null;
  return translate(ncodeOf(chapter.url), [{ no, title: chapter.title, text: chapter.text }]);
}));

// 直接打開每部小說還沒翻的下一話，不用在網站上重新找。最近讀的排最前面
function showNext(items, titles) {
  hasDrafts = items.length > 0;
  showManageLink();
  const books = new Map();
  const add = (id, no) => { if (id.startsWith("n") && no) books.set(id, Math.max(books.get(id) ?? 0, no)); };
  for (const { id, chapters } of [...state.books].sort((a, b) => (b.id === lastBook) - (a.id === lastBook))) add(id, chapters.findLast((chapter) => !volumePlace(chapter) && !(hasVolumes(chapters) && isExtra(chapter)))?.no);
  for (const { book, no } of items) add(book, no);
  $("next-originals").hidden = !books.size;
  $("next-originals").querySelector("div").replaceChildren(...[...books].slice(0, 3).map(([id, no]) => element("a", {
    className: "button", href: `${siteUrl(id)}${no + 1}/`, target: "_blank", rel: "noreferrer", textContent: t("《{0}》 ↗", findBook(id)?.title ?? titles[id] ?? id),
    onclick: () => { if (findBook(id)) lastBook = id; }, // 只複製到內文、看不出是哪部小說時，預設選這一部
  })));
  hideFinished([...books].slice(0, 3));
}

// 已經翻到最後一話的不用顯示。總話數要問網站，所以先顯示再拿掉
async function hideFinished(books) {
  for (const [id, no] of books) {
    const { total } = await api.readToc(id);
    if (total && no >= total) $("next-originals").querySelector(`a[href$="/${id}/${no + 1}/"]`)?.remove();
  }
  $("next-originals").hidden = !$("next-originals").querySelector("a");
}

// AI 翻譯

let originals = []; // 看不出是哪部小說的原文，等使用者選好小說再翻譯
let lastAdded = ""; // 上一次排進翻譯的小說，連續貼同一部時不用重選

async function openOriginals(sources) {
  const found = parseChapters(sources);
  if (!found.chapters.length) throw new Error(t("貼上的內容或檔案裡沒有找到內文。"));
  originals = found.chapters;
  say("");
  $("add-summary").textContent = t("找到 {0} 話原文", originals.length);
  const notes = originals.slice(0, 5).map((chapter) => t("{0}（{1} 字）", chapter.title || t("（無標題）"), chapter.size.toLocaleString()));
  if (originals.length > 5) notes.push(t("…還有 {0} 話，最後一話是「{1}」", originals.length - 5, originals.at(-1).title));
  $("add-notes").replaceChildren(...[...notes, ...found.notes].map((text) => element("li", { textContent: text })));
  // 還沒存進書庫的新小說也可以選，才能接著翻下一話
  const { titles } = await api.readDrafts();
  const pending = Object.entries(titles).map(([id, title]) => ({ id, title }));
  fillBooks("add-book", t("新的小說…"), pending);
  if ([...$("add-book").options].some(({ value }) => value === lastAdded)) $("add-book").value = lastAdded;
  $("add-new").hidden = $("add-book").value !== "new";
  // 每 6000 字左右用一次
  const uses = originals.reduce((sum, chapter) => sum + Math.ceil(chapter.size / 6000), 0);
  const { usage } = state;
  const left = usage && !usage.exhausted && usage.limit !== null ? t("，今天約剩 {0} 次", Math.max(usage.limit - usage.used, 0)) : "";
  $("add-start").textContent = t("開始翻譯 {0} 話（至少用 {1} 次{2}）", originals.length, uses, left);
  $("add-form").hidden = false;
  $("add-form").scrollIntoView();
}

$("add-book").onchange = () => { $("add-new").hidden = $("add-book").value !== "new"; };

$("add-form").onsubmit = guard(async (event) => {
  event.preventDefault();
  const isNew = $("add-book").value === "new";
  const bookTitle = isNew ? $("add-title").value.trim() : "";
  const url = isNew ? $("add-url").value.trim() : "";
  if (url && !contentsUrl(url)) throw new Error(t("來源網址不正確，請重新複製網址列的網址。"));
  const id = isNew ? ncodeOf(url) || (bookTitle && `x${Math.floor(Date.now() / 1000)}`) : $("add-book").value;
  if (!id) throw new Error(t("請填寫書名。"));
  if (await translate(id, originals.map(({ title, text }) => ({ no: null, title, text })), { title: bookTitle, url: contentsUrl(url) })) {
    lastAdded = id;
    $("add-form").hidden = true;
    $("add-url").value = $("add-title").value = "";
  }
});

$("choose-originals").onclick = () => $("original-files").click();
$("original-files").onchange = guard(async () => {
  const files = [...$("original-files").files];
  $("original-files").value = "";
  if (files.length) await openOriginals(await readFiles(files));
});

const hasKey = () => state.settings.providers[state.settings.provider].has_key;

// 排進翻譯清單。書庫裡已經有的先問要不要重翻，回傳有沒有繼續。不是「小説家になろう」的新小說要給 {title: 書名, url: 來源網址}
async function translate(id, chapters, newBook = {}) {
  const book = findBook(id);
  const exists = ({ no, title }) => book?.chapters.some((item) => (no ? item.no === no : title && item.original === title));
  const repeated = chapters.filter(exists);
  if (repeated.length === chapters.length) {
    if (!confirm(chapters.length > 1
      ? t("這些話都已經翻譯過，要再翻譯一次嗎？會用掉 AI 的額度。原本的譯文會留成舊版本。")
      : t("這一話已經翻譯過，要再翻譯一次嗎？會用掉 AI 的額度。原本的譯文會留成舊版本。"))) return false;
  } else if (repeated.length && !confirm(t("有 {0} 話已經翻譯過。按「確定」全部翻譯，按「取消」只翻譯其他 {1} 話。", repeated.length, chapters.length - repeated.length))) {
    chapters = chapters.filter((chapter) => !repeated.includes(chapter));
  }
  const added = await addDrafts(id, chapters, hasKey(), newBook);
  if (hasKey()) toast(added ? t("已排進 {0} 話。", added) : t("這些內容已經在清單裡了。"));
  else {
    showGuide();
    $("guide").scrollIntoView();
    $("guide-input").focus();
    toast(t("已經收好了，填好金鑰就會開始翻譯。"));
  }
  return true;
}

$("queue-start").onclick = guard(() => startQueue(true));
$("cancel").onclick = guard(() => api.pauseDrafts());

function showProgress(job, item, unfinished) {
  const title = item?.original ?? "";
  say(t("還有 {0} 項，{1}：{2}…{3}　{4} 秒", unfinished, item?.kind === "terms" ? translateMessage(title) : t("正在翻譯「{0}」", title), translateMessage(job.message), job.detail ? `　${translateMessage(job.detail)}` : "", job.seconds));
  $("message-model").textContent = job.model && t("目前模型：{0}", translateMessage(job.model));
  $("message-switched").textContent = translateMessage(job.switched);
  $("cancel").hidden = false;
  $("close-message").hidden = true;
}

async function finishTranslating(job, items) {
  await refresh(); // 更新剩餘用量
  const done = items.filter((item) => item.state === "done").length;
  const failed = items.filter((item) => item.state === "failed").length;
  if (job.paused) return say(translateMessage(job.error));
  if (job.error) throw Object.assign(new Error(translateMessage(job.error)), { detail: job.error_detail });
  const notes = [translateMessage(job.notice), translateMessage(job.switched), failed ? t("有 {0} 話翻譯失敗，原因寫在清單裡。", failed) : ""].filter(Boolean);
  say(notes.join(" "));
  if (job.new_terms) await reloadTerms();
  showGuide();
  if (done && !$("view-add").hidden) $("done").scrollIntoView();
  toast([done ? t("翻譯完成，{0} 話等待存入。", done) : "", job.message === "整理名詞" ? t("名詞對照表新增了 {0} 個名詞。", job.new_terms) : ""].join("") || t("完成了。"));
}

// 貼上已翻譯的章節

function fillBooks(name, newLabel, pending = []) {
  const selected = findBook($(name).value) ? $(name).value : lastBook;
  $(name).replaceChildren(
    ...[...state.books, ...pending.filter(({ id }) => !findBook(id))].map((book) => element("option", { value: book.id, textContent: book.title })),
    element("option", { value: "new", textContent: newLabel }));
  if (findBook(selected)) $(name).value = selected;
}

function showPaste() {
  fillBooks("paste-book", t("新增小說…"));
  $("new-book").hidden = $("paste-book").value !== "new";
}

// 目前選擇的小說編號；新小說不是「小説家になろう」的時是空字串
const targetBook = () => ($("paste-book").value === "new" ? ncodeOf($("book-url").value.trim()) : $("paste-book").value);

const pastedTocs = {}; // 還沒存進書庫的小說，先把貼過的目錄留在這裡
let pasted = null; // 正在確認的內容：{sources: [{name, text}], page: 網頁寫明的 {no, title}}

// 清單要存進的小說：已經有哪些話，以及貼過的目錄
async function readTarget(id) {
  const ncode = id.startsWith("n") ? id : "";
  const toc = id ? await api.readToc(id) : { episodes: {}, serial: true, total: null };
  toc.episodes = { ...toc.episodes, ...pastedTocs[ncode] };
  const book = findBook(id);
  return { ncode, toc: book ? addEvidence(book, toc) : toc, existing: new Set(book?.chapters.map((chapter) => chapter.no)), saved: book?.chapters ?? [] };
}

$("paste-book").onchange = $("book-url").onchange = guard(async () => {
  $("new-book").hidden = $("paste-book").value !== "new";
  if (!$("paste-batch").hidden) pasteBatch.updateBook(await readTarget(targetBook()));
});

async function pasteToc({ ncode, episodes }) {
  const isNumbers = !$("view-numbers").hidden;
  if (isNumbers && !await linkBook(numbersBook(), ncode)) return;
  if (!isNumbers && $("view-add").hidden && $("view-paste").hidden) await go("#paste");
  if (!$("view-paste").hidden) {
    if ($("paste-batch").hidden) {
      $("paste-book").value = findBook(ncode) ? ncode : "new";
      $("new-book").hidden = $("paste-book").value !== "new";
    }
    if ($("paste-book").value === "new" && !ncodeOf($("book-url").value.trim())) $("book-url").value = siteUrl(ncode);
    if (targetBook() !== ncode) throw new Error(t("貼上的目錄是另一部小說的，請確認選擇的小說。"));
  }
  pastedTocs[ncode] = { ...pastedTocs[ncode], ...episodes };
  let fixed = [];
  if (findBook(ncode)) {
    await api.saveToc(ncode, episodes);
    fixed = await fixNumbers(ncode); // 要在存入新章節之前更正，新的才不會疊在排錯的章節上
  }
  if (isNumbers) await route();
  if (!$("paste-batch").hidden) pasteBatch.updateBook(await readTarget(targetBook()));
  await showDrafts();
  const numbers = Object.keys(episodes).map(Number);
  toast(t("已讀取第 {0}～{1} 話的目錄。{2}", Math.min(...numbers), Math.max(...numbers), fixed.length ? describeMoves(fixed) : ""));
  if (isNumbers) await refreshNumbers(ncode);
}

// 日文、中文對照的內容只留中文。讀其他語言的人不需要
const filterText = (text) => (isToChinese() ? keepChinese(text) : null);

const pasteBatch = createBatch({ onSave: guard(savePasted) });
$("paste-batch").append(pasteBatch.node);

async function pasteTranslated(chapter) {
  const id = ncodeOf(chapter.url);
  if ($("paste-book").value === "new" && id && !$("book-url").value) $("book-url").value = siteUrl(id);
  const isOther = id && targetBook() !== id;
  const [, number] = chapter.url.match(/\/(\d+)\/$/) ?? [];
  // 網頁本身寫明是這部小說的第幾話時，話數一定正確
  const page = number && !isOther ? { no: Number(number), title: chapter.title } : null;
  pasted = { sources: [{ name: chapter.title, text: chapter.text }], page };
  if (page?.title && !filterText(chapter.text) && ($("paste-book").value !== "new" || $("book-title").value.trim())) {
    return savePasted([{ no: page.no, title: page.title, text: chapter.text, original_title: "", origin: "page" }]);
  }
  await openBatch();
  if (isOther) say(t("貼上的內容看起來是另一部小說，請確認選擇的小說和話數。"), true);
}

async function openBatch() {
  say("");
  const filtered = pasted.sources.map(({ text }) => filterText(text));
  const removed = filtered.flatMap((result) => result?.removed ?? []);
  const sources = pasted.sources.map((source, i) => ($("keep-chinese").checked && filtered[i] ? { ...source, ...filtered[i] } : source));
  const found = parseChapters(sources, pasted.page);
  if (!found.chapters.length) throw new Error(t("貼上的內容或檔案裡沒有找到內文。"));
  $("batch-filter").hidden = !removed.length;
  $("removed-summary").textContent = $("keep-chinese").checked ? t("移除了 {0} 行日文，點開檢查", removed.length) : t("有 {0} 行日文會一起存入，點開檢查", removed.length);
  $("removed-lines").replaceChildren(...removed.map(({ text, sure }) =>
    element("li", {}, text, ...(sure ? [] : [element("small", { textContent: t("　沒有假名，依前後文判斷") })]))));
  pasteBatch.show(found.chapters, await readTarget(targetBook()), found.notes);
  $("find-pasted").disabled = !hasKey();
  $("find-pasted").checked = hasKey() && localStorage.getItem("find-terms") !== "off";
  const size = pasted.sources.reduce((sum, { text }) => sum + text.length, 0);
  $("find-pasted-hint").textContent = hasKey() ? describeUses(size, Math.ceil(size / 40000)) : t("填好 API 金鑰才能使用。");
  $("paste-batch").hidden = false;
  $("paste-batch").scrollIntoView();
}

$("keep-chinese").onchange = guard(openBatch);
$("find-pasted").onchange = () => localStorage.setItem("find-terms", $("find-pasted").checked ? "on" : "off");

$("choose-files").onclick = () => $("text-files").click();
$("text-files").onchange = guard(async () => {
  const files = [...$("text-files").files];
  $("text-files").value = "";
  if (!files.length) return;
  pasted = { sources: await readFiles(files), page: null };
  await openBatch();
});

async function savePasted(chapters) {
  const isNew = $("paste-book").value === "new";
  const findTerms = hasKey() && localStorage.getItem("find-terms") !== "off";
  const { book, no } = await api.savePasted({
    chapters,
    book: isNew ? "" : $("paste-book").value,
    book_title: $("book-title").value,
    book_url: $("book-url").value,
    toc: pastedTocs[targetBook()] ?? {},
  });
  for (const name of ["book-title", "book-url"]) $(name).value = "";
  $("paste-batch").hidden = true;
  $("keep-chinese").checked = true;
  $("paste-book").value = "";
  await openSaved({ book, no }, new Set(chapters.map((chapter) => chapter.no)).size);
  if (!findTerms) return;
  // 用原本貼上的內容整理，附有日文時才能對照
  await api.findTerms(book, pasted.sources.map(({ text }) => text).join("\n"));
  await startQueue(false);
}

// 匯入檔案

const showImport = (found) => openImport(found, {
  guard, toast, readTarget, refresh, books: () => state.books,
  async save(values) {
    const saved = await api.savePasted({ book_url: "", toc: {}, ...values });
    await refresh();
    const moves = await fixNumbers(saved.book);
    return { book: saved.book, no: moves.find((move) => move.no === saved.no && !move.version)?.to ?? saved.no };
  },
  // 全部存好之後，打開第一個存入的地方；只有匯入整部小說時，回到最近讀的地方。place 是 {book, no}
  async finish({ place, chapters, books }) {
    if (!place) reading = loadLastPlace();
    if (place) await go(`#${place.book}/${place.no}`);
    else await route();
    await showDrafts();
    toast([books ? t("已匯入 {0} 部小說。", books) : "", chapters ? t("已存入 {0} 話。", chapters) : ""].join(""));
  },
});

async function openSaved({ book, no }, count) {
  delete pastedTocs[book]; // 已經存進書庫了
  await refresh();
  // 新的章節可能讓之前推算的話數更準確，也可能把排錯的擠成舊版本，所以整本重新排一次
  const moves = await fixNumbers(book);
  await go(`#${book}/${moves.find((move) => move.no === no && !move.version)?.to ?? no}`);
  await showDrafts();
  toast(t("已存入 {0} 話。", count));
}

// 同步後更新畫面

let isUsed = false; // 這次打開後，使用者有沒有操作過
for (const name of ["pointerdown", "keydown", "wheel"]) addEventListener(name, () => { isUsed = true; }, { passive: true, capture: true });
document.addEventListener("visibilitychange", () => { isUsed = false; });

// books 是被更新的小說，place 是別台裝置較新的閱讀位置
async function showSynced({ books, place, pictures }) {
  if (pictures && !$("view-read").hidden) await showPictures(false);
  if (books.length) {
    await refresh();
    if (!$("view-backup").hidden) await showBackup(state.books);
    const [id, no] = location.hash.slice(1).split("/");
    if (!$("view-read").hidden && books.includes(id)) {
      const isKept = findBook(id)?.chapters.some((chapter) => chapter.no === Number(no));
      await (isKept ? route() : go("#backup"));
    }
  }
  const [id, no] = place?.key.split("/") ?? [];
  const chapter = findBook(id)?.chapters.find((item) => item.no === Number(no));
  if (!chapter) return;
  const resume = guard(async () => {
    $("resume").hidden = true;
    stopMoving();
    adoptLastPlace(place);
    $("view-read").hidden = true; // 不要再記住原本的位置
    reading = loadLastPlace();
    await go(`#${reading}`);
  });
  // 剛打開、還沒操作時直接接著讀；正在使用時先問
  if (!isUsed && (!$("view-read").hidden || !canRead())) return resume();
  $("resume-text").textContent = t("另一台裝置讀到《{0}》{1}", findBook(id).title, chapter.title);
  $("resume").hidden = false;
  $("resume-button").onclick = resume;
}
// 掃描 QR 碼連接完成後，直接接著讀；別台裝置還沒有讀過時，打開書庫
const showConnected = () => $("resume").hidden ? setNav(true) : $("resume-button").onclick();
$("resume-close").onclick = () => { $("resume").hidden = true; };

// 離開頁面前記住讀到哪裡。手機切到別的 App 時不會有 pagehide
addEventListener("pagehide", savePlace);
document.addEventListener("visibilitychange", savePlace);

// 收起或展開書庫

function setNav(open) {
  $("nav").classList.toggle("closed", !open);
  $("toggle-nav").setAttribute("aria-expanded", open);
  showPreferences(false); // 收起後再打開，先看到書庫
  localStorage.setItem("nav", open ? "open" : "closed");
}

$("toggle-preferences").onclick = () => showPreferences($("preferences").hidden);
$("nav-shade").onclick = () => setNav(false); // iPhone 上，按沒有按鈕的空白處不會傳到下面的監聽
$("toggle-nav").onclick = () => setNav($("nav").classList.contains("closed"));
setNav(!isNarrow && localStorage.getItem("nav") !== "closed");

addEventListener("keydown", (event) => {
  // 視窗開著時，Esc 用來關閉視窗；選字時用來取消選字
  if (event.key !== "Escape" || event.repeat || event.isComposing || document.querySelector("dialog[open]")) return;
  setNav($("nav").classList.contains("closed"));
});

// 按書庫以外的地方就收起；手機上選了要看的頁面也收起。先攔截，才不會因為按下後畫面更新而判斷錯
addEventListener("click", (event) => {
  // 程式自己觸發的點擊（例如左右鍵換話）不算
  if (!event.isTrusted) return;
  const isChoosing = isNarrow && event.target.closest("nav a");
  if (isChoosing || !event.target.closest("nav, #toggle-nav, dialog")) setNav(false);
}, true);

// 依網址的 # 切換畫面

const canRead = () => { const [id, no] = reading.split("/"); return findBook(id)?.chapters.some((chapter) => chapter.no === Number(no)); };

// 「新增與管理」從第一個分頁開始；有還沒存入的譯文時，直接到「AI 翻譯」
let manageLink = "";
let hasDrafts = false;
const showManageLink = () => { $("toggle-manage").href = manageLink || (hasDrafts ? "#add" : "#backup"); };

const route = guard(async () => {
  stopMoving();
  if (!$("view-read").hidden) rememberPlace(reading);
  say("");
  await refresh();
  const hash = location.hash.slice(1);
  const chapter = hash.match(/^([nx]\d\w*)\/(\d+)$/);
  const view = chapter ? "read" : /^(glossary|numbers)\//.test(hash) ? hash.split("/")[0] : manageViews.includes(hash) ? hash : "backup";
  if (view === "read") await showChapter(chapter[1], Number(chapter[2]));
  if (view === "glossary") await showGlossary(findBook(hash.split("/")[1]));
  if (view === "numbers") await showNumbersView(hash.split("/")[1]);
  if (view === "add" || view === "paste") await showLanguages();
  if (view === "paste") showPaste();
  if (view === "add") {
    showAi();
    await showDrafts();
  }
  if (view === "backup") await showBackup(state.books);
  if (view === "download") await showDownload();
  showGuide();
  const isManaging = manageViews.includes(view);
  $("manage").hidden = !isManaging;
  // 「新增與管理」蓋在閱讀的上層，按第二下就回到原本讀的地方
  const canReturn = isManaging && canRead();
  manageLink = canReturn ? `#${reading}` : "";
  showManageLink();
  $("toggle-manage").classList.toggle("open", canReturn);
  $("manage-label").textContent = canReturn ? t("回到閱讀") : t("新增與管理");
  for (const tab of document.querySelectorAll(".tabs a")) {
    if (tab.hash === `#${view}`) tab.setAttribute("aria-current", "page");
    else tab.removeAttribute("aria-current");
  }
  if (view !== "read") hideWhere();
  $("toggle-nav").classList.remove("away");
  for (const name of views) $(`view-${name}`).hidden = name !== view;
  if (view === "read") {
    reading = hash;
    restorePlace(hash); // 要等內文顯示後才有高度
    lastTop = main.scrollTop;
    saveLastPlace(reading);
  }
});

// 重新計算的時間要換成那個語言的寫法
addEventListener("translated", () => showUsage(state.usage));

let routing;
let receiveShare = () => {}; // 網址是別人分享的 QR 碼時，打開匯入
addEventListener("hashchange", () => { routing = route().then(() => receiveShare()); });

async function go(hash) {
  if (location.hash === hash) return route();
  location.hash = hash;
  await new Promise((resolve) => addEventListener("hashchange", resolve, { once: true }));
  await routing;
}

startDrafts({ readTarget, findBook, guard, showProgress, onSaved: openSaved, onFinish: finishTranslating, onRender: showNext });
startKeys(toast);
startGlossary({ guard, toast, startQueue, refresh });
startUsage();
startSwipe({ go, setNav });
startLanguages(guard);
const openFiles = startBackup({ guard, toast, onOpened: showImport });
await startApp();
state = await api.readState();
await startPreferences(); // 字型載入後才排版，才能準確回到上次讀的地方
if (!location.hash && canRead()) {
  history.replaceState(null, "", `#${reading}`);
  setNav(false); // 直接看到內文，不讓書庫蓋住
}
// 還沒讀過任何一話時，先看到怎麼設定同步，資料才不會只存在一台裝置
if (!location.hash) {
  history.replaceState(null, "", "#backup");
  setNav(false);
}
await route();
await showDrafts();
// 舊版工具存錯的話數，打開閱讀器時就自動更正
await guard(async () => {
  let moves = [];
  for (const { id } of [...state.books]) moves = [...moves, ...await fixNumbers(id)];
  if (!moves.length) return;
  await route();
  toast(describeMoves(moves));
})();
await startSync({ guard, say, toast, onChange: showSynced, onDownload: guard(refresh), onConnect: showConnected });
receiveShare = startShare({ guard, go: async (hash) => { setNav(false); await go(hash); }, openFiles });
await receiveShare();
