// AI 設定，以及呼叫 Gemini、Claude、OpenAI
import { ChapterError, HttpError, NetworkError, UserError } from "./errors.js";
import { choose } from "./languages.js";
import { fetchJson, streamJson } from "./net.js";
import * as store from "./store.js";
import * as usage from "./usage.js";

const SETTINGS = "設定.json";
const GEMINI = "https://generativelanguage.googleapis.com/v1beta/models/";
const GEMINI_WAIT = 90; // Gemini 多久沒有回應就換模型（秒）
const ANSWER_WAIT = 300; // Claude、OpenAI 一次回傳全部內容，要等久一點（秒）
const CLAUDE_HEADERS = { "anthropic-version": "2026-10-21", "anthropic-dangerous-direct-browser-access": "true" };

const PROVIDERS = {
  gemini: { name: "Gemini", model: "gemini-3.6-flash" },
  claude: { name: "Claude", model: "claude-opus-5-6" },
  openai: { name: "OpenAI", model: "gpt-6.2-sol" },
};
// 選用的 Gemini 模型太忙或沒有回應時，依序改用這些同樣有免費額度的模型
const GEMINI_BACKUPS = ["gemini-3.6-flash", "gemini-3.5-flash-lite"];
const BUSY_TIME = 600_000;
const MAX_RETRY_DELAY = 90; // 每分鐘次數用完時，最多願意等幾秒
const LIGHT_MODEL = "gemini-3.5-flash-lite"; // 整理名詞這類簡單的工作用，免費次數比較多
const busy = new Map();

const describe = (model) => (model.includes("lite") ? `${model}（輕量模型，品質可能較低）` : model);

function loadSettings() {
  const saved = store.readJson(SETTINGS) ?? {};
  const providers = Object.fromEntries(Object.entries(PROVIDERS).map(([id, { model }]) => [id, { model, key: "", ...saved.providers?.[id] }]));
  return { provider: saved.provider ?? "gemini", providers, languages: saved.languages };
}

// 給頁面用的設定，不含金鑰本身
export function publicSettings() {
  const { provider, providers } = loadSettings();
  return {
    provider,
    providers: Object.fromEntries(Object.entries(providers).map(([id, { model, key }]) => [id, { name: PROVIDERS[id].name, model, has_key: Boolean(key) }])),
  };
}

// 翻譯的語言 {from, to}
export const languages = () => choose(loadSettings().languages);
export const saveLanguages = ({ from, to }) => store.change(() => store.writeJson(SETTINGS, { ...loadSettings(), languages: { from, to } }));

// 給頁面顯示的估計用量。沒有使用 Gemini 時回傳 null
export function publicUsage() {
  const { provider, providers: { gemini } } = loadSettings();
  if (provider !== "gemini" || !gemini.key) return null;
  const next = geminiModels(gemini.model).slice(1).find((name) => !usage.read(name).exhausted);
  return { model: gemini.model, ...usage.read(gemini.model), next: next && describe(next), reset: usage.nextReset() };
}

// 顯示錯誤之前先拿掉金鑰
export function clean(text) {
  for (const { key } of Object.values(loadSettings().providers)) if (key) text = text.replaceAll(key, "（金鑰）");
  return text.replace(/AIza[\w-]{10,}|sk-[\w*-]{6,}|Bearer\s+\S+/g, "（金鑰）");
}

// 先確認金鑰和模型能用才儲存。連不上而無法確認時仍然儲存，回傳要顯示的提醒
export async function saveSettings({ provider, model, key }) {
  const wanted = model.trim() || PROVIDERS[provider].model;
  const saved = loadSettings().providers[provider].key;
  const used = key.trim() || saved;
  const warning = used ? await checkKey(provider, wanted, used) : "";
  await store.change(() => {
    const settings = loadSettings();
    settings.provider = provider;
    settings.providers[provider] = { model: wanted, key: used };
    if (provider === "gemini" && used !== saved) usage.clear();
    store.writeJson(SETTINGS, settings);
  });
  return warning;
}

// 查詢模型的資料來確認金鑰，不會用掉翻譯次數
async function checkKey(provider, model, key) {
  const { name } = PROVIDERS[provider];
  const wrong = `這組 ${name} 金鑰不能用。請回到金鑰頁，按複製圖示重新複製整組金鑰再貼上。`;
  if (!/^[\x21-\x7e]+$/.test(key)) throw new UserError(wrong);
  const [url, headers] = {
    gemini: [GEMINI, { "x-goog-api-key": key }],
    claude: ["https://api.anthropic.com/v1/models/", { "x-api-key": key, ...CLAUDE_HEADERS }],
    openai: ["https://api.openai.com/v1/models/", { Authorization: `Bearer ${key}` }],
  }[provider];
  try {
    await fetchJson(url + encodeURIComponent(model), { headers });
  } catch (error) {
    if (!(error instanceof NetworkError)) throw error;
    if ([400, 401, 403].includes(error.status)) throw new UserError(wrong);
    if (error.status === 404) throw new UserError(`${name} 沒有「${model}」這個模型。把「模型」欄清空再儲存，就會使用預設的模型。`);
    if (!(error instanceof HttpError)) return `已儲存，但現在連不上 ${name}，所以還沒確認金鑰能不能用。請檢查網路。`;
  }
  return "";
}

export function requireKey() {
  const { provider, providers } = loadSettings();
  if (!providers[provider].key) {
    throw new UserError(`還沒有填 ${PROVIDERS[provider].name} 的 API 金鑰，請先到「AI 翻譯」的「AI 設定」填寫。貼上的內容已經留在清單裡，填好後按「繼續翻譯」。`);
  }
}

// 回傳 {text, model}。limit 是總共最多等幾秒；isLight 是簡單的工作，用 Gemini 時改用輕量模型。
// 只是連不上時，丟出的 UserError 會附上 isOffline
export async function ask(system, prompt, job, { limit, isLight = false } = {}) {
  const { provider, providers } = loadSettings();
  const { key, model } = providers[provider];
  const { name } = PROVIDERS[provider];
  const wanted = isLight && provider === "gemini" ? LIGHT_MODEL : model;
  job.model = `${name} ${describe(wanted)}`;
  job.switched = "";
  try {
    const answer = await CALLS[provider]({ model: wanted, key, system, prompt, job, limit });
    job.check();
    return { text: answer.text, model: `${name} ${describe(answer.model)}` };
  } catch (error) {
    job.check();
    if (error instanceof HttpError) throw new UserError(explain(error, name));
    if (!(error instanceof NetworkError)) throw error;
    const message = error.isTimeout ? `${name} 太久沒有回應，可能正在忙。請稍後再試，或到「AI 設定」換一個模型。` : `連不上 ${name}，請檢查網路後再試。`;
    throw Object.assign(new UserError(message), { isOffline: true });
  }
}

function explain({ status, body }, name) {
  const reason = {
    401: "API 金鑰不正確",
    403: "API 金鑰沒有使用權限",
    404: "找不到這個模型，請到「AI 設定」檢查模型名稱",
    429: "已達到用量上限，請稍後再試；免費額度可能要等到隔天",
    503: "AI 目前太忙，請稍後再試",
  }[status] ?? `回傳錯誤 ${status}`;
  return `${name}：${reason}。${body.message ?? ""}`;
}

const stopped = (name, reason) => new ChapterError(`${name} 沒有完成這次的回答（${reason}）。可以重試，或換一個 AI。`);

// Gemini

const geminiModels = (model) => [model, ...GEMINI_BACKUPS.filter((backup) => backup !== model)];

// 每日免費次數用完時，回傳 Gemini 回報的上限（沒有寫時是 0）；其他錯誤回傳 null
function dailyLimit(error) {
  if (error.status !== 429) return null;
  const violation = (error.body.details ?? []).flatMap((detail) => detail.violations ?? []).find(({ quotaId }) => quotaId?.includes("RequestsPerDay"));
  return violation ? Number(violation.quotaValue ?? 0) : null;
}

// 每分鐘次數用完時，回傳要等幾秒；其他錯誤回傳 null
function retryDelay(error) {
  if (error.status !== 429 || dailyLimit(error) !== null) return null;
  const detail = (error.body.details ?? []).find((item) => item.retryDelay);
  const seconds = detail ? parseFloat(detail.retryDelay) + 1 : Infinity;
  return seconds <= MAX_RETRY_DELAY ? seconds : null;
}

async function wait(seconds, job) {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    job.check();
    job.detail = `每分鐘的次數用完了，等 ${Math.ceil((end - Date.now()) / 1000)} 秒後繼續`;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  job.detail = "";
}

async function askGemini({ model, job, limit, ...request }) {
  const models = geminiModels(model);
  const left = models.filter((name) => !usage.read(name).exhausted);
  const usable = left.length ? left : models;
  const free = usable.filter((name) => Date.now() - (busy.get(name) ?? 0) > BUSY_TIME);
  const ready = free.length ? free : usable;
  const deadline = limit ? Date.now() + limit * 1000 : Infinity;
  const send = (name) => streamGemini({ model: name, job, deadline, ...request });
  for (const name of ready) {
    if (name !== model) {
      job.model = `Gemini ${describe(name)}`;
      job.switched = `${model} ${usage.read(model).exhausted ? "今天的免費次數用完了" : "太忙或沒有回應"}，已改用 ${describe(name)}`;
    }
    try {
      try {
        return { text: await send(name), model: name };
      } catch (error) {
        const seconds = error instanceof NetworkError ? retryDelay(error) : null;
        if (seconds === null || limit) throw error;
        await wait(seconds, job);
        return { text: await send(name), model: name };
      }
    } catch (error) {
      if (!(error instanceof NetworkError)) throw error;
      const isLast = name === ready.at(-1);
      const perDay = dailyLimit(error);
      if (perDay !== null) {
        await usage.exhaust(name, perDay);
        if (isLast) throw error;
        job.check();
        continue;
      }
      const isOverloaded = [500, 503, 504].includes(error.status) || error.isTimeout;
      if (!isOverloaded || isLast || Date.now() > deadline) throw error;
      // 有時間限制的請求本來就等得短，逾時不代表模型真的太忙
      if (!(limit && error.isTimeout)) busy.set(name, Date.now());
      job.check();
    }
  }
}

async function streamGemini({ model, key, system, prompt, job, deadline }) {
  let text = "";
  let reason = "";
  let isCounted = false;
  await streamJson(`${GEMINI}${model}:streamGenerateContent?alt=sse`, {
    headers: { "x-goog-api-key": key },
    timeout: Math.max(Math.min(GEMINI_WAIT, (deadline - Date.now()) / 2000), 1),
    signal: job.signal,
    body: {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      ...(/^gemini-[34]/.test(model) && { generationConfig: { thinkingConfig: { thinkingLevel: "low" } } }),
    },
    onEvent(event) {
      if (!isCounted) usage.add(model);
      isCounted = true;
      job.check();
      if (Date.now() > deadline) throw new NetworkError("逾時", true);
      if (event.error) throw new UserError(`Gemini：${event.error.message ?? "回傳錯誤"}`);
      if (event.promptFeedback?.blockReason) throw stopped("Gemini", event.promptFeedback.blockReason);
      for (const candidate of event.candidates ?? []) {
        text += (candidate.content?.parts ?? []).filter((part) => !part.thought).map((part) => part.text ?? "").join("");
        reason = candidate.finishReason ?? reason;
      }
      if (text) job.detail = `已收到 ${text.split("\n").length} 行`;
    },
  });
  if (reason !== "STOP") throw stopped("Gemini", reason || "連線中斷");
  return text;
}

// Claude、OpenAI

async function askClaude({ model, key, system, prompt, job, limit }) {
  const result = await fetchJson("https://api.anthropic.com/v1/messages", {
    body: { model, max_tokens: 32000, system, messages: [{ role: "user", content: prompt }] },
    headers: { "x-api-key": key, ...CLAUDE_HEADERS }, timeout: limit ?? ANSWER_WAIT, signal: job.signal,
  });
  if (result.stop_reason !== "end_turn") throw stopped("Claude", result.stop_reason);
  return { text: result.content.filter(({ type }) => type === "text").map(({ text }) => text).join(""), model };
}

async function askOpenai({ model, key, system, prompt, job, limit }) {
  const result = await fetchJson("https://api.openai.com/v1/responses", {
    body: { model, instructions: system, input: prompt, store: false },
    headers: { Authorization: `Bearer ${key}` }, timeout: limit ?? ANSWER_WAIT, signal: job.signal,
  });
  if (result.status !== "completed") throw stopped("OpenAI", result.incomplete_details?.reason ?? result.status);
  const parts = result.output.filter(({ type }) => type === "message").flatMap(({ content }) => content);
  return { text: parts.filter(({ type }) => type === "output_text").map(({ text }) => text).join(""), model };
}

const CALLS = { gemini: askGemini, claude: askClaude, openai: askOpenai };
