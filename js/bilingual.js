// 「一段日文＋一段中文」的內容只留下中文。
import { headingNumber, readHeading } from "./split.js";

// 日文不會用到、中文很常見的字（繁體和簡體）
const CHINESE = /[們你妳她嗎呢吧啊喔哦這沒說還麼啦呀哪對會個裡讓從來點氣學實聲與為將經關發變讀應當體兩樣處歲话说没还吗么个对让谁给过时问见这们为从样觉覺啥您]/g;
const HIRAGANA = /[ぁ-ゖ]/g;
const KANA = /[ぁ-ゖァ-ヺー]/g;
const LETTER = /[ぁ-ゖァ-ヺー一-鿿々]/g;
const count = (text, pattern) => text.match(pattern)?.length ?? 0;

// ja 日文、zh 中文、"" 單看這一行無法判斷（例如只有漢字的短句）
export function language(line) {
  // 中文句子裡可能引用日文，例如「露露（ルル）」，先看引號以外的部分
  const outside = line.replace(/[「『（(][^」』）)]*[」』）)]/g, "");
  const text = count(outside, LETTER) ? outside : line;
  const letters = count(text, LETTER);
  const kana = count(text, KANA);
  const chinese = count(text, CHINESE);
  if (!letters) return "";
  if (!kana) return chinese ? "zh" : "";
  const isJapanese = kana / letters >= 0.2 && (count(text, HIRAGANA) || kana === letters);
  // 人名可能用到這些字，所以有假名時以假名的多寡為準
  if (isJapanese && kana > chinese) return "ja";
  return chinese ? "zh" : "";
}

// 標題的代號：話數，或沒有話數的序章、番外；不是標題時是 null
function headingKey(text) {
  const number = headingNumber(text);
  return number ?? (readHeading(text) ? "special" : null);
}

const difference = (a, b) => Math.abs(a.length - b.length) / Math.max(a.length, b.length);

// 一句日文、一句中文輪流出現：找出每一對。回傳 Map(日文的位置 → 中文的位置)
function pairLines(lines) {
  const jaFirst = lines.find((line) => line.lang).lang === "ja";
  const [first, second] = jaFirst ? ["ja", "zh"] : ["zh", "ja"];
  const fits = (line, lang) => !line.lang || line.lang === lang;
  // best[i]：從第 i 行到最後的最小代價；沒有配對的行會單獨留下
  const best = Array(lines.length + 1).fill(0);
  const paired = Array(lines.length).fill(false);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    best[i] = best[i + 1] + 1;
    const [a, b] = [lines[i], lines[i + 1]];
    if (!b || !fits(a, first) || !fits(b, second)) continue;
    const unsure = !a.lang && !b.lang ? 0.2 + 0.9 * difference(a.text, b.text) : 0;
    if (unsure + best[i + 2] <= best[i]) {
      best[i] = unsure + best[i + 2];
      paired[i] = true;
    }
  }
  const pairs = new Map();
  for (let i = 0; i < lines.length; i += paired[i] ? 2 : 1) {
    if (paired[i]) pairs.set(jaFirst ? i : i + 1, jaFirst ? i + 1 : i);
  }
  return pairs;
}

// 好幾行日文、好幾行中文輪流出現：無法判斷的行跟著前後的行走
function fillBlocks(lines) {
  const labels = lines.map((line) => line.lang);
  const second = labels.find(Boolean) === "ja" ? "zh" : "ja";
  let start = 0; // 目前這一大段（相同語言）從哪裡開始
  let previous = 0; // 前一大段有幾行
  for (let i = 0; i < labels.length; i += 1) {
    if (labels[i]) {
      if (i && labels[i] !== labels[i - 1]) [previous, start] = [i - start, i];
      continue;
    }
    let end = i;
    while (end < labels.length && !labels[end]) end += 1;
    const before = labels[i - 1];
    const after = labels[end];
    let split = before ? end : i; // 在這之前的跟著前一段，之後的跟著下一段
    if (before && after && before !== after) {
      // 標題一定是新的一段；沒有標題時，日文和中文的行數應該一樣，用這點找出分界
      const heading = lines.slice(i, end).findIndex((line) => headingKey(line.text) !== null);
      let last = end;
      while (last < labels.length && labels[last] === after) last += 1;
      const equal = before === second ? start + previous : Math.round((start + last) / 2);
      split = heading >= 0 ? i + heading : Math.min(end, Math.max(i, equal));
    }
    for (let k = i; k < end; k += 1) labels[k] = k < split ? before : after;
    if (split < end && before) [previous, start] = [split - start, split];
    i = end - 1;
  }
  return labels;
}

// 不是中日對照時回傳 null。否則回傳：
//   text 只剩中文的內容，removed 移除的行 {text, sure}，originals 是 Map(text 的第幾行 → 對應的日文)
export function keepChinese(source) {
  const lines = [];
  let blanks = 0;
  for (const raw of source.replace(/\r\n?/g, "\n").split("\n")) {
    const text = raw.trim();
    if (text) lines.push({ text, raw, blanks, lang: language(text) });
    blanks = text ? 0 : blanks + 1;
  }
  const size = (lang) => lines.filter((line) => line.lang === lang).reduce((sum, line) => sum + line.text.length, 0);
  const [ja, zh] = [size("ja"), size("zh")];
  if (Math.min(ja, zh) < (ja + zh) * 0.15 || !ja || !zh) return null;

  // 相鄰的兩行都看得出語言時，大多不同就是一句日文、一句中文
  const neighbors = lines.slice(1).map((line, i) => [lines[i].lang, line.lang]).filter(([a, b]) => a && b);
  const alternates = neighbors.length > 0 && neighbors.filter(([a, b]) => a !== b).length >= neighbors.length * 0.7;
  const pairs = alternates ? pairLines(lines) : new Map();
  const labels = alternates ? lines.map((line, i) => (pairs.has(i) ? "ja" : line.lang)) : fillBlocks(lines);

  const partners = new Map([...pairs].map(([from, to]) => [to, lines[from].text]));
  // 沒有翻譯到的日文標題要留著，不然會少切一話
  const translated = new Set(lines.flatMap((line, i) => (labels[i] === "ja" ? [] : [headingKey(line.text)])));
  const isLonelyHeading = (line, i) => {
    const number = headingKey(line.text);
    return number !== null && !pairs.has(i) && !translated.has(number);
  };

  const output = [];
  const removed = [];
  const originals = new Map();
  let gap = 0;
  let headings = []; // 還沒找到對應中文標題的日文標題
  lines.forEach((line, i) => {
    gap = Math.max(gap, line.blanks);
    if (labels[i] === "ja" && !isLonelyHeading(line, i)) {
      removed.push({ text: line.text, sure: line.lang === "ja" });
      if (headingKey(line.text) !== null) headings.push(line.text);
      return;
    }
    if (output.length) output.push(...Array(gap).fill(""));
    gap = 0;
    const key = headingKey(line.text);
    const original = partners.get(i) ?? (key === null ? undefined : headings.find((text) => headingKey(text) === key));
    if (key !== null) headings = [];
    if (original) originals.set(output.length, original);
    output.push(line.raw);
  });
  return { text: output.join("\n"), removed, originals };
}
