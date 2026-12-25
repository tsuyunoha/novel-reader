// 介面的語言。程式裡直接寫中文，其他語言用中文查 lang/ 裡的翻譯；{0}、{1} 是要填入的內容。
// 小說的譯文、書庫的檔案和傳給 AI 的指示都不受影響。
import { adaptKeys } from "./device.js";

const LOCALES = { "zh-Hant": "zh-TW", ja: "ja-JP", ko: "ko-KR", en: "en-US" };
const root = globalThis.document?.documentElement;
export let language = root?.lang || "zh-Hant"; // 由 boot.js 決定
export let locale = LOCALES[language];
let messages = await load(language);
let patterns = listPatterns();

async function load(name) {
  return name === "zh-Hant" ? {} : (await import(`./lang/${name}.js`)).default;
}

// 後端傳來的訊息已經填好內容，所以用句型比對。越具體的句型越先比對
function listPatterns() {
  return Object.keys(messages).filter((key) => /\{\d\}/.test(key)).sort((a, b) => b.length - a.length).map((key) => ({
    key,
    order: [...key.matchAll(/\{(\d)\}/g)].map((match) => Number(match[1])),
    pattern: new RegExp(`^${key.split(/\{\d\}/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("([^]*?)")}$`),
  }));
}

// 記住畫面上的文字是怎麼來的，換語言時才能在原地換掉：顯示的文字 → 用現在的語言重做一次
const made = new Map();
const LIMIT = 20_000; // 翻譯進度每秒都不一樣，太多時從最舊的開始忘記
function remember(text, again) {
  if (!text) return text;
  made.delete(text);
  made.set(text, again);
  if (made.size > LIMIT) made.delete(made.keys().next().value);
  return text;
}
// 純數字不換：英文的「34」可能是「34 字」，但填進句子的 34 也可能是時間
const renew = (value) => (typeof value === "string" && /\D/.test(value) ? made.get(value)?.() ?? value : value);

const fill = (text, values) => text.replace(/\{(\d)\}/g, (_, i) => values[i]);
export function t(text, ...values) {
  const result = fill(messages[text] ?? text, values);
  if (values.includes(result)) return result; // 只有填入的內容，不用換
  return remember(result, () => t(text, ...values.map(renew)));
}

export function translateMessage(text) {
  if (!text) return text;
  return remember(findMessage(text), () => translateMessage(text));
}

function findMessage(text) {
  if (messages[text] !== undefined) return messages[text];
  for (const { key, order, pattern } of patterns) {
    const match = text.match(pattern);
    if (!match) continue;
    const values = [];
    order.forEach((position, i) => { values[position] = match[i + 1] && findMessage(match[i + 1]); });
    return fill(messages[key], values);
  }
  return text;
}

// 頁面

const CHINESE = /[一-鿿]/;
const NAMES = ["aria-label", "title", "placeholder"];
const SKIPPED = "[data-language], script, style, #read-title, #read-body"; // 語言的名稱和小說內文不換
const sentences = new Map(); // 夾著連結或按鍵的整句：顯示的 HTML → 中文的 HTML
const shown = new WeakMap(); // 文字節點或屬性 → {text, again}。不同的中文可能翻成一樣的字，所以記在節點上

// 句子裡夾著連結或按鍵時整句一起翻，語序才會自然；夾著欄位時只能分段翻
const isSentence = (node, texts) => node.children.length > 0 && texts.length > 0 && !node.querySelector("[id], [data-id], input, select");

const withCtrl = (text) => text.replaceAll("⌘", "Ctrl"); // Mac 上的 Ctrl 會換成 ⌘，比對時要換回來

function setSentence(node, chinese) {
  const html = messages[chinese] ?? chinese;
  if (node.innerHTML.trim() !== html) node.innerHTML = html;
  sentences.set(node.innerHTML.trim(), chinese);
}

function setText(node, again) {
  const text = again();
  const old = node.data.trim();
  node.data = made.has(node.data) || !old ? text : node.data.replace(old, () => text); // 留著前後的空白
  shown.set(node, { text: node.data, again });
}

// isFirst：剛打開，頁面還是中文。之後是把目前的語言換成另一種
function translatePage(page, isFirst) {
  for (const node of page.querySelectorAll("*")) {
    if (!page.contains(node) || node.closest(SKIPPED)) continue;
    if (node.localName === "template") translatePage(node.content, isFirst);
    for (const name of NAMES) {
      const place = node.getAttributeNode(name);
      if (!place?.value) continue;
      const { value } = place;
      const before = shown.get(place);
      const again = isFirst ? CHINESE.test(value) && (() => t(value)) : before?.text === value ? before.again : made.get(value);
      if (!again) continue;
      place.value = again();
      shown.set(place, { text: place.value, again });
    }
    if (node.matches("input[name=type]")) node.value = renew(node.value); // 名詞對照表的類型
    const texts = [...node.childNodes].filter((child) => child.nodeType === 3 && (shown.has(child) || child.data.trim()));
    if (isSentence(node, texts)) {
      const html = node.innerHTML.trim();
      const chinese = isFirst ? texts.some((child) => CHINESE.test(child.data)) && html : sentences.get(withCtrl(html));
      if (chinese) {
        setSentence(node, chinese);
        continue;
      }
    }
    for (const child of texts) {
      const text = child.data.trim();
      if (isFirst) {
        if (CHINESE.test(text)) setText(child, () => t(text));
        continue;
      }
      const data = withCtrl(child.data);
      const before = shown.get(child);
      const again = before?.text === data ? before.again : made.get(data) ?? made.get(data.trim());
      if (again) setText(child, again);
    }
  }
  adaptKeys(page);
}

// 在原地換語言，不重新整理，所以捲動的位置和填到一半的內容都會留著
let wanted = language;
export async function changeLanguage(name) {
  wanted = name;
  const next = await load(name);
  if (wanted !== name) return; // 又選了別的
  messages = next;
  patterns = listPatterns();
  language = name;
  locale = LOCALES[name];
  root.classList.add("ready");
  root.lang = name;
  translatePage(document, false);
  dispatchEvent(new Event("translated")); // 日期之類的內容由各頁面自己更新
}

if (root) {
  translatePage(document, true);
  root.classList.add("ready");
}
