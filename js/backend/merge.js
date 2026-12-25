// 兩台裝置都改過同一部小說時的合併。base 是上次同步的內容，用來分辨是哪一邊改的：
// 只有一邊改過就照那一邊；兩邊都改過同一話時，較新的當主要版本，另一份留成舊版本。
import * as library from "./library.js";
import * as store from "./store.js";

const { INFO, GLOSSARY, TOC, VOLUMES, TERMS_SAVED } = library;
const isChapter = (path) => path.startsWith(`${library.CHAPTERS}/`);

// 三方比對一個值。兩邊都改過時由 resolve 決定
function choose(base, mine, theirs, resolve) {
  if (mine === theirs || theirs === base) return mine;
  if (mine === base) return theirs;
  return mine === undefined ? theirs : theirs === undefined ? mine : resolve(mine, theirs);
}

function mergeFields(base, mine, theirs) {
  const keys = new Set([...Object.keys(mine), ...Object.keys(theirs)]);
  return Object.fromEntries([...keys].flatMap((key) => {
    const value = choose(base[key], mine[key], theirs[key], (a, b) => (key === TERMS_SAVED && b > a ? b : a));
    return value === undefined ? [] : [[key, value]];
  }));
}

const splitNames = (text) => text.split("、").filter(Boolean);

// 兩邊改成不同的譯名時，較新的當譯名，另一個記在舊譯名，之後仍然可以一起更新譯文
function mergeTerm(mine, theirs, isMineNewer) {
  const [first, second] = isMineNewer ? [mine, theirs] : [theirs, mine];
  const old = new Set([...splitNames(first.old), ...splitNames(second.old), second.zh]);
  old.delete(first.zh);
  return { ...second, ...first, old: [...old].join("、") };
}

function mergeGlossary(base, mine, theirs, isMineNewer) {
  const index = (terms) => new Map(terms.map((term) => [term.ja || `=${term.zh}`, JSON.stringify(term)]));
  const [b, m, t] = [base, mine, theirs].map(index);
  return [...new Set([...m.keys(), ...t.keys()])].flatMap((key) => {
    const term = choose(b.get(key), m.get(key), t.get(key), (x, y) => JSON.stringify(mergeTerm(JSON.parse(x), JSON.parse(y), isMineNewer)));
    return term ? [JSON.parse(term)] : [];
  });
}

// 把 theirs 合併進書庫裡的這部小說。base 和 theirs 是「從書名資料夾開始的路徑 → 文字」
export function mergeBook(ncode, base, theirs) {
  const { files, folder } = library.readFolder(ncode);
  const conflicts = [];
  for (const path of new Set([...files.keys(), ...theirs.keys()])) {
    if (!isChapter(path)) continue;
    const mine = files.get(path);
    const text = choose(base.get(path), mine, theirs.get(path), (ours) => {
      conflicts.push(path);
      return ours;
    });
    if (text === mine) continue;
    if (text === undefined) store.remove(`${folder}/${path}`);
    else store.write(`${folder}/${path}`, text);
  }
  for (const path of conflicts) library.addVersion(ncode, path.slice(library.CHAPTERS.length + 1), theirs.get(path));
  library.settleChapters(ncode);

  const info = [base, files, theirs].map((side) => library.parseFields(side.get(INFO) ?? ""));
  const isMineNewer = (info[1].fields[TERMS_SAVED] ?? "") >= (info[2].fields[TERMS_SAVED] ?? "");
  const terms = [base, files, theirs].map((side) => library.parseGlossary(side.get(GLOSSARY) ?? ""));
  store.write(`${folder}/${INFO}`, library.formatFields(
    choose(info[0].title, info[1].title, info[2].title, (mine) => mine),
    mergeFields(...info.map(({ fields }) => fields)),
  ));
  library.saveGlossary(ncode, mergeGlossary(...terms, isMineNewer), "");
  const volumes = choose(base.get(VOLUMES), files.get(VOLUMES), theirs.get(VOLUMES), (mine) => mine);
  if (volumes !== undefined) store.write(`${folder}/${VOLUMES}`, volumes);
  else if (files.has(VOLUMES)) store.remove(`${folder}/${VOLUMES}`);
  library.saveToc(ncode, { ...library.parseToc(theirs.get(TOC) ?? ""), ...library.readToc(ncode) });
}
