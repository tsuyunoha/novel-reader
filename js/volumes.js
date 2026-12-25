// 分成一卷一卷的目錄（例如「第十五卷」「EX 短篇集」「第十六卷」）。書庫裡照卷數排的小說，用卷名加上標題對照，
// 因為每一卷都有「序章」「後記」。每一卷的位置從「卷數 × 1000 + 1」開始；
// 沒有卷數的短篇集，接在目錄上的前一卷後面，從「卷數 × 1000 + 501」開始。
import { headingNumber, readHeading, readVolume, VOLUME_SIZE, volumePlace } from "./split.js";

const EXTRA = 500;

export const normalize = (title) => title.normalize("NFKC").replace(/[\s\p{P}\p{S}]/gu, "").toLowerCase();

export const hasVolumes = (chapters) => chapters.some((chapter) => volumePlace(chapter));

// 沒有卷數的短篇集，在照卷數排的小說裡
export const isExtra = ({ no, title }) => no % VOLUME_SIZE > EXTRA && !readHeading(title)?.volume;

// 側邊欄顯示的話數
export function placeLabel(chapter, isAlone) {
  const place = volumePlace(chapter) ?? { volume: Math.floor(chapter.no / VOLUME_SIZE), index: chapter.no % VOLUME_SIZE };
  if (isExtra(chapter)) return `${chapter.title.match(/^[a-z]{1,4}(?![a-z])/i)?.[0].toUpperCase() ?? "+"}-${place.index - EXTRA}`;
  if (!place.volume) return chapter.no;
  return isAlone ? place.volume : `${place.volume}-${place.index}`;
}

// 決定目錄上每一篇的位置，contents 是依順序的 [{group, title}]，回傳 [{no, group, title}]。沒有分卷時是空的
export function numberContents(contents) {
  const counts = new Map(); // 起點 → 已經有幾篇
  let volume = 0;
  let isFound = false;
  const entries = contents.map(({ group, title }) => {
    const found = readVolume(group);
    if (found) {
      volume = found.volume;
      isFound = true;
    }
    const start = volume * VOLUME_SIZE + (found ? 0 : EXTRA);
    counts.set(start, (counts.get(start) ?? 0) + 1);
    return { no: start + counts.get(start), group, title };
  });
  const fits = [...counts].every(([start, count]) => count < (start % VOLUME_SIZE ? VOLUME_SIZE - EXTRA : EXTRA));
  return isFound && fits ? entries : [];
}

// 放圖片的那一章，每個來源取的名稱都不同
const PICTURES = /插[圖图畫画絵]|挿絵|口絵|彩[頁页圖图插]|[圖图]片|illust|삽화/i;

// 兩個標題有多少字相同，0 到 1
function likeness(a, b) {
  const rest = [...b];
  const same = [...a].filter((char) => {
    const at = rest.indexOf(char);
    if (at >= 0) rest.splice(at, 1);
    return at >= 0;
  }).length;
  return (2 * same) / ([...a].length + [...b].length);
}

// 目錄整理成一卷一卷：{key, name: 去掉卷數的卷名, start, end: 最後一篇的位置, entries}
function listGroups(entries) {
  const groups = new Map();
  for (const entry of entries) {
    const volume = readVolume(entry.group);
    const key = volume ? volume.volume : normalize(entry.group);
    if (!groups.has(key)) groups.set(key, { key, name: normalize(volume ? volume.rest : entry.group), entries: [] });
    groups.get(key).entries.push({ no: entry.no, title: entry.title, key: normalize(entry.title) });
  }
  return groups;
}

// 把書庫裡的每一份對到目錄。items 依目前的順序排好，每一項是 {no, title, version, sure, isPictures}，version 是 null 代表目前的版本。
// 回傳 {places, matched}：places 是每一項的新位置，null 是和這份目錄無關的；
// special 是標題不像「序章」「後記」那樣重複出現的有幾項，matched 是其中和目錄相同的有幾項
export function placeItems(items, entries) {
  const groups = listGroups(entries);
  const slots = new Set(entries.map(({ no }) => no));
  const places = items.map(() => null);

  // 屬於哪一卷，以及去掉卷名的標題
  const known = items.map(({ title }) => {
    const volume = readVolume(title);
    if (volume) {
      const group = groups.get(volume.volume);
      if (!group) return null;
      const rest = normalize(volume.rest);
      const isListed = group.entries.some(({ key }) => key === rest);
      return { group, key: !isListed && group.name && rest.startsWith(group.name) ? rest.slice(group.name.length) : rest };
    }
    const key = normalize(title);
    const group = [...groups.values()].filter((other) => typeof other.key === "string" && other.key && key.startsWith(other.key))
      .sort((a, b) => b.key.length - a.key.length)[0];
    if (group) return { group, key: key.slice(group.key.length) };
    // 標題沒有寫卷名時，整份目錄只有一篇是這個標題才能確定
    const same = [...groups.values()].flatMap((other) => other.entries.filter((entry) => entry.key === key).map(() => other));
    return same.length === 1 ? { group: same[0], key } : null;
  });
  // 使用者說要保留的話數不動
  items.forEach(({ no, sure }, i) => { if (sure === "keep" && !slots.has(no)) known[i] = null; });
  const keyOf = (i) => (known[i] ? `${known[i].group.key}/${known[i].key}` : null);

  const counts = Map.groupBy([...groups.values()].flatMap(({ entries: list }) => list.map(({ key }) => key)), (key) => key);
  let special = 0;
  let matched = 0;
  for (const group of groups.values()) {
    const members = items.flatMap((_, i) => (known[i]?.group === group ? [i] : []));
    const used = new Set();
    const put = (i, entry) => {
      places[i] = entry.no;
      used.add(entry);
    };
    const same = (i) => group.entries.filter((entry) => entry.key === known[i].key);
    for (const i of members) {
      const [entry, ...others] = same(i);
      const isCommon = counts.get(known[i].key)?.length > 1;
      if (!isCommon) special += 1;
      if (!entry) continue;
      if (!isCommon) matched += 1;
      if (!others.length) put(i, entry);
    }
    // 同一卷有好幾篇「幕間」時，看前後兩篇是哪一篇來決定
    const mains = members.filter((i) => items[i].version === null);
    const around = (i) => {
      const at = mains.indexOf(i);
      return [mains.slice(0, at).findLast((k) => places[k]), mains.slice(at + 1).find((k) => places[k])].map((k) => places[k]);
    };
    for (const i of [...mains, ...members.filter((k) => items[k].version !== null)]) {
      if (places[i] || !same(i).length) continue;
      const main = mains.find((k) => items[k].no === items[i].no);
      if (items[i].version !== null && main !== undefined && keyOf(main) === keyOf(i)) continue; // 同一篇的舊版本
      const [before = 0, after = Infinity] = items[i].version === null ? around(i) : [];
      const free = same(i).filter((entry) => !used.has(entry));
      const near = free.filter(({ no }) => no > before && no < after);
      put(i, near.find(({ no }) => no === items[i].no) ?? near[0] ?? free[0] ?? same(i)[0]);
    }

    // 目錄寫「插圖」，書庫裡可能叫「插畫」「彩頁」，或看內容才知道全部是圖片
    const drawings = group.entries.filter((entry) => PICTURES.test(entry.title) && !used.has(entry));
    for (const i of mains.filter((k) => !places[k] && (PICTURES.test(items[k].title) || items[k].isPictures))) {
      if (drawings.length) put(i, drawings.shift());
    }

    // 標題有幾個字不同（例如簡體和繁體）：先找最像的，再看前後兩篇之間是不是剛好剩這幾篇
    // 舊版本已經對到的，目前的版本只是標題翻得不同，就是同一篇
    for (const i of mains.filter((k) => !places[k])) {
      const old = members.find((k) => items[k].version !== null && items[k].no === items[i].no && places[k]
        && likeness(known[i].key, known[k].key) >= 0.6 && numberOf(items[k].title) === numberOf(items[i].title));
      if (old !== undefined) places[i] = places[old];
    }
    const left = mains.filter((i) => !places[i]);
    const pairs = left.flatMap((i) => group.entries.filter((entry) => !used.has(entry) && headingNumber(entry.title) === numberOf(items[i].title))
      .map((entry) => ({ i, entry, score: likeness(known[i].key, entry.key) }))).filter(({ score }) => score >= 0.6).sort((a, b) => b.score - a.score);
    for (const { i, entry } of pairs) if (!places[i] && !used.has(entry)) put(i, entry);
    for (let from = 0; from < mains.length; from += 1) {
      if (places[mains[from]]) continue;
      let to = from;
      while (to < mains.length && !places[mains[to]]) to += 1;
      const before = from ? places[mains[from - 1]] : 0;
      const after = to < mains.length ? places[mains[to]] : Infinity;
      const gap = group.entries.filter((entry) => entry.no > before && entry.no < after && !used.has(entry));
      if (gap.length === to - from) gap.forEach((entry, k) => put(mains[from + k], entry));
      from = to;
    }
    // 整卷只剩一篇對不上，目錄也剛好只剩一篇，就是它，不管現在排在哪裡
    const lost = mains.filter((i) => !places[i]);
    const unused = group.entries.filter((entry) => !used.has(entry));
    if (lost.length === 1 && unused.length === 1) put(lost[0], unused[0]);
  }

  // 目錄上沒有的，接在那一卷的最後。同一話的舊版本跟著目前的版本走
  const taken = new Set(slots);
  items.forEach(({ no, version }, i) => { if (version === null && !places[i]) taken.add(no); });
  const added = new Map(); // 標題 → 新的位置
  const append = (i, start) => {
    const key = keyOf(i) ?? `${start}/${normalize(items[i].title)}`;
    if (!added.has(key)) {
      let no = start;
      while (taken.has(no)) no += 1;
      taken.add(no);
      added.set(key, no);
    }
    return added.get(key);
  };
  const isMain = ({ version }) => version === null;
  const settle = (i) => {
    if (places[i]) return;
    const { no } = items[i];
    const last = known[i]?.group.entries.at(-1).no;
    // 已經排在那一卷的後面，或和這份目錄無關又沒有占到別篇的位置，就不用動
    const isAfter = known[i] && no > last && Math.floor(no / VOLUME_SIZE) === Math.floor(last / VOLUME_SIZE) && (no % VOLUME_SIZE > EXTRA) === (last % VOLUME_SIZE > EXTRA);
    if (isAfter && isMain(items[i])) places[i] = no;
    else if (known[i]) places[i] = append(i, last + 1);
    else if (slots.has(no)) places[i] = append(i, Math.max(...entries.filter((entry) => Math.floor((entry.no - 1) / EXTRA) === Math.floor((no - 1) / EXTRA)).map((entry) => entry.no)) + 1);
  };
  items.forEach((item, i) => { if (isMain(item)) settle(i); });
  items.forEach((item, i) => {
    if (isMain(item) || places[i]) return;
    const main = items.findIndex((other) => isMain(other) && other.no === item.no);
    const isSame = main < 0 || !known[i] || keyOf(main) === keyOf(i)
      || (known[main]?.group === known[i].group && numberOf(item.title) !== null && numberOf(items[main].title) === numberOf(item.title));
    if (isSame) places[i] = main < 0 ? null : places[main];
    else settle(i);
  });
  return { places, special, matched, count: known.filter(Boolean).length };
}

// 去掉卷數後，標題寫的是第幾章
const numberOf = (title) => headingNumber(readVolume(title)?.rest ?? title);

// 書庫裡的每一份，目前的版本和舊版本都要對照
export const listItems = (book) => book.chapters.flatMap((chapter) => [
  { ...chapter, version: null }, ...chapter.versions.map((version) => ({ ...version, no: chapter.no, version: version.id })),
]);

// 這份目錄是不是同一部小說的
export function fitsBook(book, entries) {
  const items = listItems(book).filter(({ version }) => version === null);
  const { special, matched, count } = placeItems(items, entries);
  return count > 0 && matched >= special * 0.3;
}
