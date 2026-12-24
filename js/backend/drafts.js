// 等待翻譯和等待存入的章節。
//
// 每一話都存成「待存入」裡的一個檔案，所以關掉頁面或中途出錯，都不會弄丟已經翻好的譯文。
// 還沒進書庫的新小說，書名和名詞對照表也先放在這裡，存入第一話時才建立。
import * as ai from "./ai.js";
import { Cancelled, ChapterError, UserError } from "./errors.js";
import { Job } from "./job.js";
import { fits } from "./languages.js";
import * as library from "./library.js";
import * as names from "./names.js";
import * as source from "./source.js";
import * as store from "./store.js";
import * as terms from "./terms.js";
import { translateLines } from "./translate.js";
import { splitLines } from "./text.js";

export const ROOT = "待存入";
const ITEM_FILE = /^\d+\.json$/;
const META_FILE = /^新小說_(.+)\.json$/;
const EMPTY = { state: "waiting", error: "", title: "", lines: [], model: "" };

const NOT_FOUND = { title: "", source: "AI 翻譯", terms: [] }; // 沒有現成的譯名，書名由 AI 翻譯

let job = null;

const itemFile = (id) => `${ROOT}/${id}.json`;
const metaFile = (book) => `${ROOT}/新小說_${book}.json`;

const readItems = () => store.list(ROOT).filter((name) => ITEM_FILE.test(name)).map((name) => store.readJson(`${ROOT}/${name}`)).sort((a, b) => a.id - b.id);
const newBooks = () => store.list(ROOT).flatMap((name) => name.match(META_FILE)?.[1] ?? []);

// 編號依加入的時間排序
const nextId = () => Math.max(Date.now() * 1000, ...readItems().map((item) => item.id + 1));

// 修改清單裡的一項。翻譯途中可能已經被使用者移除，這時不做任何事
function update(id, values) {
  if (store.has(itemFile(id))) store.writeJson(itemFile(id), { ...store.readJson(itemFile(id)), ...values });
}

// 排隊

export const isRunning = () => Boolean(job?.running);

const contentKey = (item) => JSON.stringify([item.book, item.no, item.original, item.text]);

// 加入排隊。內容相同的不重複加入，回傳加入了幾話。編號是 x 開頭的新小說要給 title，url 是它的來源網址
export function add(book, chapters, title = "", url = "") {
  const isUnknown = book.startsWith("x") && !library.hasBook(book) && !store.has(metaFile(book));
  if (!library.BOOK_ID.test(book) || (isUnknown && !title)) throw new UserError("請先選擇小說，或填寫小說的網址。");
  return store.change(() => {
    if (isUnknown) store.writeJson(metaFile(book), { ...NOT_FOUND, url, novel: { title, author: "", serial: true, total: null } });
    const known = new Set(readItems().map(contentKey));
    const first = nextId();
    let added = 0;
    for (const { no, title, text } of chapters) {
      const item = { id: first + added, book, no, original: title.trim(), text: text.trim(), ...EMPTY };
      if (!item.text || known.has(contentKey(item))) continue;
      known.add(contentKey(item));
      store.writeJson(itemFile(item.id), item);
      added += 1;
    }
    return added;
  });
}

// 把從譯文整理名詞的工作排進同一個清單，一樣可以暫停、重試，關掉頁面也不會不見
export const addTermsWork = (book, text) => store.change(() => {
  const parts = terms.split(text);
  const first = nextId();
  parts.forEach((part, i) => store.writeJson(itemFile(first + i), {
    id: first + i, kind: "terms", book, no: null, original: `整理名詞（${i + 1}/${parts.length}）`, text: part, ...EMPTY,
  }));
});

// 小說換了作品編號，還沒存入的章節也要跟著換。要在 store.change() 裡呼叫
export function relink(book, ncode) {
  for (const item of readItems()) if (item.book === book) update(item.id, { book: ncode });
}

// 從第一個還沒翻譯的開始。retry 時也重試失敗的
export async function start(retry) {
  if (isRunning()) return;
  if (retry) {
    await store.change(() => {
      for (const item of readItems()) if (item.state === "failed") update(item.id, { state: "waiting", error: "" });
    });
  }
  if (isRunning() || !readItems().some((item) => item.state === "waiting")) return;
  ai.requireKey();
  job = new Job();
  run(job);
}

export const pause = () => job?.cancel();

// 切到別的 App 時，手機會中斷連線。記下這件事，回來後才能接著翻譯
let wasHidden = false;
document.addEventListener("visibilitychange", () => { wasHidden ||= document.hidden; });
const untilVisible = () => new Promise((resolve) => {
  const check = () => {
    if (document.hidden) return;
    document.removeEventListener("visibilitychange", check);
    resolve();
  };
  document.addEventListener("visibilitychange", check);
  check();
});

async function run(job) {
  try {
    for (;;) {
      const item = readItems().find(({ state }) => state === "waiting");
      if (!item) {
        job.running = false;
        return;
      }
      job.item = item.id;
      wasHidden = document.hidden;
      try {
        await (item.kind === "terms" ? findTerms(item, job) : translateItem(item, job));
      } catch (error) {
        if (error instanceof ChapterError) await store.change(() => update(item.id, { state: "failed", error: ai.clean(error.message) })); // 只有這一話有問題，繼續翻下一話
        else if (error.isOffline && wasHidden) await untilVisible(); // 回來後重翻這一話
        else throw error;
      }
      job.check();
    }
  } catch (error) {
    if (error instanceof Cancelled) return;
    if (error instanceof UserError) job.stop(ai.clean(error.message));
    else job.stop("發生未預期的錯誤，翻譯已經暫停。", ai.clean(error.stack ?? String(error)));
  }
}

async function findTerms(item, job) {
  const found = await terms.find(item.text, library.readGlossary(item.book).terms, job);
  await store.change(() => {
    job.check();
    if (!store.has(itemFile(item.id))) return;
    job.new_terms += library.addTerms(item.book, found);
    store.remove(itemFile(item.id));
  });
}

// 翻譯一話

// 還不認識的新小說：查書名、作者，日文翻成繁體中文時再查中文版的譯名
async function lookUpBook(book, { from, to }, job) {
  job.step("取得書名和作者");
  const novel = await source.fetchNovel(book);
  if (from !== "ja" || to !== "zh-Hant") return { ...NOT_FOUND, novel };
  job.step("到維基百科查中文版的書名和譯名");
  const { notice, ...found } = await names.lookUp(novel.title, novel.author, job);
  job.notice = notice || job.notice;
  return { novel, ...found };
}

// 等待存入的期間，書庫裡從別的地方多了同一本小說時，把先查到的譯名併過去
const mergeMeta = (book) => store.change(() => {
  library.addTerms(book, store.readJson(metaFile(book)).terms);
  store.remove(metaFile(book));
});

async function translateItem(item, job) {
  const { book } = item;
  const languages = ai.languages();
  if (library.hasBook(book) && store.has(metaFile(book))) await mergeMeta(book);
  const isSaved = library.hasBook(book) || store.has(metaFile(book));
  const meta = isSaved ? store.readJson(metaFile(book)) : await lookUpBook(book, languages, job);
  const known = (meta?.terms ?? library.readGlossary(book).terms).filter((term) => fits(term, languages.to));
  const before = new Set(known.map((term) => JSON.stringify(term)));

  // 沒有現成的書名時，書名放在第一行一起翻譯
  const bookTitle = meta && !meta.title ? [meta.novel.title] : [];
  const lines = splitLines(item.text).map((line) => line.trim());
  const translated = await translateLines([...bookTitle, item.original || "（無標題）", ...lines], known, languages, job);

  await store.change(() => {
    job.check();
    if (!store.has(itemFile(item.id))) return;
    if (bookTitle.length) meta.title = translated.lines.shift();
    const found = known.filter((term) => !before.has(JSON.stringify(term)));
    if (library.hasBook(book)) library.addTerms(book, found);
    else {
      library.mergeTerms(meta.terms, found);
      store.writeJson(metaFile(book), meta);
    }
    const [title, ...rest] = translated.lines;
    update(item.id, {
      state: "done", title, lines: rest, model: translated.model,
      ...(item.no === null && meta && !meta.novel.serial && { no: 1 }), // 短篇只有一話
    });
  });
}

// 清單

export function status() {
  return {
    job: job?.status() ?? { running: false },
    titles: Object.fromEntries(newBooks().map((book) => {
      const { title, novel } = store.readJson(metaFile(book));
      return [book, title || novel.title];
    })),
    items: readItems().map((item) => ({
      id: item.id, kind: item.kind ?? "", book: item.book, no: item.no, original: item.original,
      title: item.title, error: item.error, model: item.model,
      size: item.lines.reduce((sum, line) => sum + line.trim().length, 0),
      state: isRunning() && job.item === item.id ? "running" : item.state,
    })),
  };
}

export const remove = (ids) => store.change(() => {
  for (const id of ids) store.remove(itemFile(id));
  const left = new Set(readItems().map((item) => item.book));
  for (const book of newBooks()) if (!left.has(book)) store.remove(metaFile(book));
});

// 把翻好的章節存進書庫。同一話有好幾份時，排在最後的當主要版本，其他的留成舊版本
export const save = (book, chapters, toc) => store.change(() => {
  const items = chapters.map((chapter) => ({ ...chapter, no: Number(chapter.no), item: store.readJson(itemFile(chapter.id)) }));
  if (items.some(({ no, title, item }) => item?.book !== book || item.state !== "done" || !(no >= 1) || !title.trim())) {
    throw new UserError("清單和待存入的章節不一致，請重新整理頁面再試一次。");
  }
  if (!library.hasBook(book)) {
    const meta = store.readJson(metaFile(book));
    library.createBook(book, meta.novel, meta);
    store.remove(metaFile(book));
  }
  library.saveToc(book, toc);
  for (const { id, no, title, original_title, origin, item } of items) {
    library.saveChapter(book, no, { title: title.trim(), original_title: original_title || item.original, origin, model: item.model, lines: item.lines });
    store.remove(itemFile(id));
  }
  return { book, no: Math.min(...items.map(({ no }) => no)) };
});

// 備份

export const exportFiles = () => store.list(ROOT).map((name) => [`${ROOT}/${name}`, store.read(`${ROOT}/${name}`)]);

// files 是「檔名 → 文字」。已經在清單或書庫裡的不重複加入。要在 store.change() 裡呼叫
export function importFiles(files) {
  const known = new Set(readItems().map(contentKey));
  for (const [name, text] of files) {
    if (!ITEM_FILE.test(name)) continue;
    const item = JSON.parse(text);
    if (item.kind === "terms" || known.has(contentKey(item)) || (item.state === "done" && library.hasText(item.book, item.lines))) continue;
    if (!library.hasBook(item.book) && !store.has(metaFile(item.book))) {
      const meta = files.get(`新小說_${item.book}.json`);
      if (meta) store.write(metaFile(item.book), meta);
      else if (item.state === "done") continue; // 少了書名，沒辦法存進書庫
    }
    item.id = store.has(itemFile(item.id)) ? nextId() : item.id;
    store.writeJson(itemFile(item.id), item);
  }
}
