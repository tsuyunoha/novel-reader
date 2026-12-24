// 送出 HTTP 請求並讀取 JSON
import { HttpError, NetworkError } from "./errors.js";

// 執行 action(signal, restart)。超過 seconds 秒沒有呼叫 restart 就中斷；signal 是使用者按暫停時的中斷
async function withTimeout(seconds, signal, action) {
  const controller = new AbortController();
  const stop = () => controller.abort();
  let isTimeout = false;
  let timer;
  const restart = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { isTimeout = true; stop(); }, seconds * 1000);
  };
  signal?.addEventListener("abort", stop);
  if (signal?.aborted) stop();
  restart();
  try {
    return await action(controller.signal, restart);
  } catch (error) {
    // 連線的問題會是 TypeError（連不上）、AbortError（中斷）或 SyntaxError（不是 JSON）
    if (error instanceof TypeError || error instanceof SyntaxError || error.name === "AbortError") throw new NetworkError(error.message, isTimeout);
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
}

async function open(url, body, headers, signal) {
  const response = await fetch(url, {
    signal, headers: body ? { "Content-Type": "application/json", ...headers } : headers,
    ...(body && { method: "POST", body: JSON.stringify(body) }),
  });
  if (response.ok) return response;
  const data = await response.json().catch(() => null);
  throw new HttpError(response.status, data?.error && typeof data.error === "object" ? data.error : {});
}

export const fetchJson = (url, { body, headers, timeout = 10, signal } = {}) =>
  withTimeout(timeout, signal, async (inner) => (await open(url, body, headers, inner)).json());

// 逐段讀取 server-sent events，每收到一段就呼叫 onEvent。timeout 是等下一段資料的秒數上限
export const streamJson = (url, { body, headers, timeout, signal, onEvent }) =>
  withTimeout(timeout, signal, async (inner, restart) => {
    const reader = (await open(url, body, headers, inner)).body.pipeThrough(new TextDecoderStream()).getReader();
    let rest = "";
    for (;;) {
      const { done, value = "" } = await reader.read();
      restart();
      const lines = (rest + value).split("\n");
      rest = done ? "" : lines.pop();
      for (const line of lines) if (line.startsWith("data:")) onEvent(JSON.parse(line.slice(5)));
      if (done) return;
    }
  });

// 「小説家になろう」的 API 不接受網頁直接連線，所以用它提供的 JSONP
let lastCallback = 0;
export const fetchJsonp = (url, timeout = 10) => new Promise((resolve, reject) => {
  const name = `novelReaderApi${lastCallback += 1}`;
  const script = document.createElement("script");
  const finish = (action, value) => {
    clearTimeout(timer);
    script.remove();
    globalThis[name] = () => {}; // 逾時後才回來的回應就不理會
    action(value);
  };
  const timer = setTimeout(() => finish(reject, new NetworkError("逾時", true)), timeout * 1000);
  globalThis[name] = (data) => finish(resolve, data);
  script.onerror = () => finish(reject, new NetworkError("連不上"));
  script.src = `${url}&out=jsonp&callback=${name}`;
  document.head.append(script);
});
