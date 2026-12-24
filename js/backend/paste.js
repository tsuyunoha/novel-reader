// 把在其他地方翻譯好的章節存進書庫，不使用 AI
import { contentsUrl, ncodeOf } from "../links.js";
import { UserError } from "./errors.js";
import * as library from "./library.js";
import * as pictures from "./pictures.js";
import * as source from "./source.js";
import * as store from "./store.js";
import { splitLines } from "./text.js";
import { SECTIONS } from "./translate.js";

// 存入一話或很多話。先檢查全部內容，有問題就一話都不存。同一話有好幾份時，排在最後的當主要版本
// pictures 是章節用到的圖片 [[檔名, 內容]]
export async function savePasted({ book, book_title, book_url, chapters, toc, pictures: files = [] }) {
  const items = chapters.map((chapter) => ({ ...chapter, no: Number(chapter.no), title: chapter.title.trim(), text: chapter.text.trim() }));
  if (!items.length || items.some((item) => !item.text || !item.title || !(item.no >= 1))) throw new UserError("每一話都要有話數、標題和內容。");

  const target = book ? { book } : await newBook(book_title.trim(), book_url.trim());
  await pictures.save(files); // 先存圖片，才不會有章節找不到圖片
  return store.change(() => {
    if (target.novel) library.createBook(target.book, target.novel, { title: book_title.trim(), url: contentsUrl(book_url), source: library.PASTED, terms: [] });
    library.saveToc(target.book, toc);
    for (const { no, title, original_title, origin, text } of items) {
      library.saveChapter(target.book, no, {
        title, original_title, origin, model: library.PASTED,
        lines: splitLines(text).map((line) => SECTIONS.get(line.trim()) ?? line.trim()),
      });
    }
    return { book: target.book, no: Math.min(...items.map(({ no }) => no)) };
  });
}

// 回傳 {book, novel}；書庫裡已經有這部小說時沒有 novel
async function newBook(title, url) {
  if (!title) throw new UserError("請填寫新小說的書名。");
  if (url && !contentsUrl(url)) throw new UserError("來源網址不正確，請重新複製網址列的網址。");
  const book = ncodeOf(url);
  if (!book) {
    let number = Math.floor(Date.now() / 1000);
    while (library.hasBook(`x${number}`)) number += 1; // 一次匯入好幾部時，編號不能重複
    return { book: `x${number}`, novel: { title: "", author: "" } };
  }
  return library.hasBook(book) ? { book } : { book, novel: await source.fetchNovel(book) };
}
