// 頁面可以呼叫的功能。全部都在這台裝置上執行，只有翻譯、查譯名和查書名會連線
import * as ai from "./ai.js";
import * as backup from "./backup.js";
import * as drafts from "./drafts.js";
import { UserError } from "./errors.js";
import * as fonts from "./fonts.js";
import * as library from "./library.js";
import { savePasted } from "./paste.js";
import * as source from "./source.js";
import * as store from "./store.js";
import * as terms from "./terms.js";

const inChange = (action) => (...values) => store.change(() => action(...values));

const actions = {
  readState: async () => ({ books: library.listBooks(), settings: ai.publicSettings(), usage: ai.publicUsage() }),
  saveSettings: ai.saveSettings,

  readChapter: library.readChapter,
  changeVersion: inChange(library.changeVersion),
  removeChapter: inChange(library.removeChapter),
  removeBook: inChange(library.removeBook),
  moveChapters: inChange(library.moveChapters),
  keepNumbers: inChange(library.keepNumbers),
  readToc: source.readToc,
  saveToc: inChange(library.saveToc),
  async linkBook(book, ncode) {
    if (drafts.isRunning()) throw new UserError("正在翻譯，請等它完成或先暫停，再更換原文。");
    const novel = await source.fetchNovel(ncode);
    await store.change(() => {
      library.linkBook(book, ncode, novel);
      drafts.relink(book, ncode);
    });
  },
  savePasted,

  readGlossary: library.readGlossary,
  updateGlossary: inChange(library.updateGlossary),
  renameTerms: inChange(library.renameTerms),
  planTerms(book) {
    const text = library.readAllText(book);
    return { size: text.length, uses: terms.split(text).length };
  },
  // 剛貼上的譯文可能附有日文；沒有給文字時整理書庫裡的全部章節
  findTerms: (book, text) => drafts.addTermsWork(book, text || library.readAllText(book)),

  readDrafts: drafts.status,
  addDrafts: drafts.add,
  startDrafts: drafts.start,
  pauseDrafts: drafts.pause,
  removeDrafts: drafts.remove,
  saveDrafts: drafts.save,

  exportBook: backup.exportBook,
  createBackup: backup.create,
  markBackup: backup.markSaved,
  readBackupStatus: backup.status,
  restore: backup.restore,

  listFonts: fonts.listFonts,
  readFont: fonts.readFont,
  saveFont: fonts.saveFont,
};

// 可以預期的錯誤直接顯示；其他的附上細節，讓使用者複製給幫忙的人
async function run(action, values) {
  try {
    return await action(...values);
  } catch (error) {
    if (error instanceof UserError) throw new UserError(ai.clean(error.message));
    throw Object.assign(new Error("發生未預期的錯誤，這次的動作沒有完成。"), { detail: ai.clean(error.stack ?? String(error)) });
  }
}

export const { open, close } = store;
export const backend = Object.fromEntries(Object.entries(actions).map(([name, action]) => [name, (...values) => run(action, values)]));
