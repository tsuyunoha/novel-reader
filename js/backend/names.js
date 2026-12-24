// 第一次翻譯一本小說時，查中文版的書名與角色譯名。
// 來源是中文維基百科：先在日文維基找到作品，再讀它對應的中文條目。
import * as ai from "./ai.js";
import { NetworkError, UserError } from "./errors.js";
import { fetchJson } from "./net.js";
import { splitLines } from "./text.js";

const PAGE_LIMIT = 40000;
const ANSWER_LIMIT = 60; // 整理譯名最多等幾秒，超過就跳過
const skipped = (reason) => `這次沒有查到現成的中文譯名（${reason}），所以由 AI 翻譯。可以在「名詞對照表」修改。`;

const SYSTEM = `你負責從中文維基百科的條目，整理日文輕小說的中文譯名，全部使用台灣的繁體中文。
請先判斷條目是不是同一部作品（作者或書名要對得上），再照下列格式輸出，一行一筆，不要輸出其他文字：
相符|是 或 否
書名|中文書名
名詞|日文|中文|類型
規則：
- 不相符時只輸出「相符|否」。
- 書名和名詞只能照抄條目中的譯名。有多種譯名時，採用台灣出版社的譯名。
- 名詞列出條目中有日文原文對照的角色、地名、組織和專有名詞，重要的優先，最多 60 個。類型只能是：人名、地名、組織、其他。`;

const wiki = async (language, params, signal) => {
  const query = new URLSearchParams({ action: "query", format: "json", formatversion: 2, origin: "*", ...params });
  return (await fetchJson(`https://${language}.wikipedia.org/w/api.php?${query}`, { signal })).query ?? {};
};

// 回傳 {url, text}，找不到時回傳 null
async function findPage(title, signal) {
  const { pages = [] } = await wiki("ja", { generator: "search", gsrsearch: title, gsrlimit: 3, prop: "langlinks", lllang: "zh" }, signal);
  const page = pages.sort((a, b) => a.index - b.index).find((item) => item.langlinks);
  if (!page) return null;
  const name = page.langlinks[0].title;
  const texts = [];
  for (const titles of [name, `${name}角色列表`]) {
    const result = await wiki("zh", { titles, prop: "extracts", explaintext: 1, redirects: 1, converttitles: 1, variant: "zh-tw" }, signal);
    texts.push(...(result.pages ?? []).map((item) => (item.extract ?? "").slice(0, PAGE_LIMIT)));
  }
  return { url: `https://zh.wikipedia.org/zh-tw/${encodeURIComponent(name)}`, text: texts.join("\n\n") };
}

// 回傳 {title, source, terms, notice}。沒有查到時 title 是空字串，由之後的翻譯補上
export async function lookUp(title, author, job) {
  const result = { title: "", source: "AI 翻譯", terms: [], notice: "" };
  let page;
  try {
    page = await findPage(title, job.signal);
  } catch (error) {
    job.check();
    if (error instanceof NetworkError) return { ...result, notice: skipped("連不上維基百科") };
    throw error;
  }
  if (!page?.text.trim()) return result;

  job.step("整理中文版的書名和譯名");
  let answer;
  try {
    ({ text: answer } = await ai.ask(SYSTEM, `書名：${title}\n作者：${author}\n\n<條目>\n${page.text}\n</條目>`, job, { limit: ANSWER_LIMIT }));
  } catch (error) {
    if (error instanceof UserError) return { ...result, notice: skipped("AI 沒有及時整理完") };
    throw error;
  }

  const rows = splitLines(answer).map((line) => line.split("|").map((cell) => cell.trim()));
  if (!rows.some((row) => row.length === 2 && row[0] === "相符" && row[1] === "是")) return result;
  for (const [kind, ...cells] of rows) {
    // 只採用真的出現在條目裡的譯名，避免 AI 自己編造
    if (kind === "書名" && cells.length === 1 && cells[0] && page.text.includes(cells[0])) {
      Object.assign(result, { title: cells[0], source: `中文維基百科 ${page.url}` });
    }
    if (kind === "名詞" && cells.length === 3 && cells[1] && page.text.includes(cells[1])) {
      result.terms.push({ ja: cells[0], zh: cells[1], type: cells[2], source: "中文維基百科" });
    }
  }
  return result;
}
