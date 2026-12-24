// 從內文判斷現成的文本是書庫裡的哪一部小說
import * as library from "./library.js";

const normalize = (text) => text.normalize("NFKC").replace(/[\s\p{P}\p{S}]/gu, "").toLowerCase();

// 音譯的人名和地名常用的字。連續三個字以上又一再出現的，幾乎都是名字，適合用來分辨是哪一部小說
const SOUNDS = "亞亚阿艾愛爱安奧奥巴貝贝比波布卡科克達达德迪多朵厄菲芙弗加格哥古哈赫霍姬吉傑杰嘉凱凯拉菈來来萊莱蘭兰雷蕾莉里麗丽利琳露魯鲁倫伦羅罗洛瑪玛麥麦曼米蜜莫姆娜奈妮尼諾诺帕佩皮普奇琪切薩萨沙莎絲丝斯史索蘇苏塔泰坦特提蒂緹缇托瓦薇維维溫温沃西希夏雪雅伊茲兹尤澤泽";
const SOUND_NAME = new RegExp(`[${SOUNDS}]{3,8}`, "g");

function soundNames(text) {
  const counts = new Map();
  for (const [name] of text.matchAll(SOUND_NAME)) counts.set(name, (counts.get(name) ?? 0) + 1);
  return new Set([...counts].filter(([, count]) => count > 1).map(([name]) => name));
}

// 書名常附有副標題或別名，寫其中一段也算
const titlesOf = ({ title, original_title }) => [title, original_title, ...title.split(/[()（）~～]/)].map(normalize).filter((part, i, all) => part.length >= 4 && all.indexOf(part) === i);

const isSameTitle = (a, b) => a === b || (Math.min(a.length, b.length) >= 4 && (a.includes(b) || b.includes(a)));

// 唯一明顯最高的才採用，分不出來時讓使用者選
function pick(scores, least) {
  const [first, second] = [...scores].sort((a, b) => b.score - a.score);
  return first && first.score >= least && first.score >= (second?.score ?? 0) * 2 ? first.id : "";
}

// sources 是 [{id, title, fileTitle, text}]：檔案寫的作品編號、內容寫的書名、檔名寫的書名。
// 回傳每一份的 {book, reason}，reason 是 title 書名、names 人名、file 檔名；找不到時 book 是空字串
export async function identifyBooks(sources) {
  const books = library.listBooks().map((book) => ({ id: book.id, title: book.title, titles: titlesOf(book) }));
  let known = null;
  const readKnown = () => {
    known ??= books.map(({ id }) => ({
      id,
      terms: [...new Set(library.readGlossary(id).terms.map((term) => term.zh.trim()).filter((term) => term.length > 1))],
      names: soundNames(library.readAllText(id)),
    }));
    // 好幾部小說都有的名字分不出是哪一部
    const isOwn = (name, id) => known.every((book) => book.id === id || !(book.names.has(name) || book.terms.includes(name)));
    return known.map(({ id, terms, names }) => ({ id, words: new Set([...terms, ...names].filter((name) => isOwn(name, id))) }));
  };
  const findTitle = (title) => {
    const name = normalize(title);
    if (!name) return "";
    const same = books.filter((book) => normalize(book.title) === name);
    const similar = same.length ? same : books.filter((book) => book.titles.some((other) => isSameTitle(other, name)));
    return similar.length === 1 ? similar[0].id : "";
  };

  let words = null;
  return sources.map(({ id, title, fileTitle, text }) => {
    if (id && library.hasBook(id)) return { book: id, reason: "title" };
    if (title) {
      const book = findTitle(title);
      if (book) return { book, reason: "title" };
    }
    const edges = normalize(text.slice(0, 3000) + text.slice(-1000));
    const mentioned = books.filter((book) => book.titles.some((name) => edges.includes(name)));
    if (mentioned.length === 1) return { book: mentioned[0].id, reason: "title" };
    words ??= readKnown();
    const byName = pick(words.map((book) => ({ id: book.id, score: [...book.words].filter((word) => text.includes(word)).length })), 3);
    if (byName) return { book: byName, reason: "names" };
    const byFile = findTitle(fileTitle);
    return { book: byFile, reason: byFile ? "file" : "" };
  });
}
