// 「AI 翻譯」頁的語言選擇：原文是什麼語言、翻譯成什麼語言
import { locale } from "./i18n.js";
import { api } from "./api.js";
import { $, element } from "./dom.js";

let current = { from: "ja", to: "zh-Hant" };

export const isToChinese = () => current.to.startsWith("zh");

export async function showLanguages() {
  const { languages, ...chosen } = await api.readLanguages();
  current = chosen;
  const names = new Intl.DisplayNames(locale, { type: "language" });
  for (const side of ["from", "to"]) {
    $(`language-${side}`).replaceChildren(...languages.map((code) =>
      element("option", { value: code, textContent: names.of(code), selected: code === current[side] })));
  }
  $("keep-hint").hidden = !isToChinese();
}

export function startLanguages(guard) {
  for (const [side, other] of [["from", "to"], ["to", "from"]]) {
    $(`language-${side}`).onchange = guard(async (event) => {
      const next = { ...current, [side]: event.target.value };
      if (next.from === next.to) next[other] = current[side]; // 選成一樣時，兩邊對調
      await api.saveLanguages(next);
      await showLanguages();
    });
  }
  // 還沒選過時會跟著介面的語言
  addEventListener("translated", guard(async () => { if ($("language-from").options.length) await showLanguages(); }));
}
