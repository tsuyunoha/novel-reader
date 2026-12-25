// 內文是哪一種語言，換行和字型才會正確。中文裡可能夾著假名，所以要有一定的比例才算
export function languageOf(text) {
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  const has = (pattern) => (text.match(pattern)?.length ?? 0) > letters * 0.15;
  if (has(/\p{Script=Hangul}/gu)) return "ko";
  if (has(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu)) return "ja";
  return has(/\p{Script=Han}/gu) ? "zh-Hant" : "";
}
