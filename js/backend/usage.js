// 估計 Gemini 今天還剩多少免費次數。
// Gemini 不會回報剩餘次數，所以由這裡記錄成功的次數。每日上限先用推測值，
// 次數真的用完時，Gemini 的錯誤訊息會寫明這個帳號的上限，之後就改用那個數字。
import * as store from "./store.js";

const FILE = "用量.json";
// 其他使用者在 2026 年 9、10 月實測的每日上限；Google 沒有公布數字，每個帳號也可能不同
const GUESSED_LIMITS = {
  "gemini-3.7-flash": 20, "gemini-3.6-flash": 20, "gemini-3.5-flash": 20,
  "gemini-3.5-flash-lite": 500, "gemini-3.1-flash-lite": 500,
};

// 每日次數在美國太平洋時間午夜重新計算
function pacific() {
  const format = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", dateStyle: "short", timeStyle: "medium", hourCycle: "h23" });
  const parts = Object.fromEntries(format.formatToParts(new Date()).map(({ type, value }) => [type, value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, seconds: Number(parts.hour) * 3600 + Number(parts.minute) * 60 + Number(parts.second) };
}

// 下次重新計算的時間戳記（秒）
export const nextReset = () => Math.floor(Date.now() / 1000) - pacific().seconds + 86400;

// 回傳 {used, limit, reported, exhausted}。limit 是 null 代表不知道上限
export function read(model) {
  const saved = store.readJson(FILE)?.[model] ?? {};
  const isToday = saved.day === pacific().day;
  return {
    used: isToday ? saved.used : 0,
    limit: saved.limit !== undefined ? saved.limit : GUESSED_LIMITS[model] ?? null,
    reported: saved.reported ?? false,
    exhausted: isToday && Boolean(saved.exhausted),
  };
}

const update = (model, change) => store.change(() => {
  const item = read(model);
  change(item);
  store.writeJson(FILE, { ...store.readJson(FILE), [model]: { day: pacific().day, ...item } });
});

export const add = (model) => update(model, (item) => {
  item.used += 1;
  item.exhausted = false;
  if (item.limit !== null && item.used > item.limit) Object.assign(item, { limit: null, reported: false }); // 還能用，表示原本以為的上限不對
});

export const exhaust = (model, limit) => update(model, (item) => {
  item.exhausted = true;
  if (limit) Object.assign(item, { limit, reported: true });
});

// 換了金鑰，之前的次數就不算數了。要在 store.change() 裡呼叫
export const clear = () => store.remove(FILE);
