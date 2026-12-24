// AI 翻譯的原文是什麼語言、要翻譯成什麼語言
export const LANGUAGES = ["ja", "zh-Hant", "zh-Hans", "ko", "en", "es", "fr", "de", "pt", "vi", "id", "th"];

const names = new Intl.DisplayNames("zh-TW", { type: "language" });
// 給 AI 的指示裡用的名稱
export const nameOf = (code) => (code === "zh-Hant" ? "台灣的繁體中文" : names.of(code));

// 還沒選過時，翻譯成介面的語言，每個人就會讀到自己的語言
export function choose({ from, to } = {}) {
  const screen = document.documentElement.lang;
  const target = to ?? (LANGUAGES.includes(screen) ? screen : "zh-Hant");
  return { from: from ?? (target === "ja" ? "en" : "ja"), to: target };
}

const HAN = /\p{Script=Han}/u;
const SCRIPTS = { ja: /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u, "zh-Hant": HAN, "zh-Hans": HAN, ko: /\p{Script=Hangul}/u, th: /\p{Script=Thai}/u };
const LATIN_ONLY = /^[\P{L}\p{Script=Latin}]+$/u;

// 對照表的譯名能不能用在這個語言。同一部小說換過語言時，才不會把中文譯名寫進英文譯文
export function fits(term, to) {
  if (SCRIPTS[to]?.test(term.zh)) return true;
  // 英文縮寫這類名詞，或使用者自己填的
  return LATIN_ONLY.test(term.zh) && (!SCRIPTS[to] || term.source !== "AI 翻譯" || /\p{Script=Latin}/u.test(term.ja));
}
