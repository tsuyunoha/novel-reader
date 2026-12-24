// 介面的語言。程式裡直接寫中文，其他語言用中文查 lang/ 裡的翻譯；{0}、{1} 是要填入的內容。
// 小說的譯文、書庫的檔案和傳給 AI 的指示都不受影響。
import { adaptKeys } from "./device.js";

const root = globalThis.document?.documentElement;
export const language = root?.lang || "zh-Hant"; // 由 boot.js 決定
export const locale = { "zh-Hant": "zh-TW", ja: "ja-JP", ko: "ko-KR", en: "en-US" }[language];
const messages = language === "zh-Hant" ? {} : (await import(`./lang/${language}.js`)).default;

const fill = (text, values) => text.replace(/\{(\d)\}/g, (_, i) => values[i]);
export const t = (text, ...values) => fill(messages[text] ?? text, values);

// 後端傳來的訊息已經填好內容，所以用句型比對。越具體的句型越先比對
const patterns = Object.keys(messages).filter((key) => /\{\d\}/.test(key)).sort((a, b) => b.length - a.length).map((key) => ({
  key,
  order: [...key.matchAll(/\{(\d)\}/g)].map((match) => Number(match[1])),
  pattern: new RegExp(`^${key.split(/\{\d\}/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("([^]*?)")}$`),
}));

export function translateMessage(text) {
  if (!text || messages[text] !== undefined) return messages[text] ?? text;
  for (const { key, order, pattern } of patterns) {
    const match = text.match(pattern);
    if (!match) continue;
    const values = [];
    order.forEach((position, i) => { values[position] = translateMessage(match[i + 1]); });
    return fill(messages[key], values);
  }
  return text;
}

const CHINESE = /[一-鿿]/;

function translatePage(page) {
  for (const node of page.querySelectorAll("*")) {
    if (!node.isConnected && !page.contains(node) || node.closest("[data-language], script")) continue;
    if (node.localName === "template") translatePage(node.content);
    for (const name of ["aria-label", "title", "placeholder"]) if (CHINESE.test(node.getAttribute(name))) node.setAttribute(name, t(node.getAttribute(name)));
    const texts = [...node.childNodes].filter((child) => child.nodeType === 3 && CHINESE.test(child.data));
    if (!texts.length) continue;
    // 句子裡夾著連結或按鍵時整句一起翻，語序才會自然；夾著欄位時只能分段翻
    if (node.querySelector("[id], [data-id], input, select")) for (const child of texts) child.data = child.data.replace(child.data.trim(), () => t(child.data.trim()));
    else node.innerHTML = t(node.innerHTML.trim());
  }
}

if (language !== "zh-Hant") {
  translatePage(document);
  root.classList.add("ready");
}
adaptKeys(document);
