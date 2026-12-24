// 目前這次翻譯的進度。頁面會定時來讀，也可以要求暫停
import { Cancelled } from "./errors.js";

export class Job {
  running = true;
  item = null;
  paused = false;
  message = "";
  detail = "";
  model = "";
  switched = "";
  started = Date.now();
  error = "";
  error_detail = "";
  notice = "";
  new_terms = 0;
  #controller = new AbortController();

  // 暫停時會中斷正在等待的連線
  get signal() { return this.#controller.signal; }

  // 進入下一個步驟，重新計算秒數
  step(message) {
    this.check();
    this.message = message;
    this.detail = "";
    this.started = Date.now();
  }

  check() {
    if (!this.running) throw new Cancelled();
  }

  cancel() {
    this.paused = this.running;
    this.stop("已暫停。翻好的都留著，還沒翻的可以按「繼續翻譯」。");
  }

  stop(error, detail = "") {
    if (!this.running) return;
    this.error = error;
    this.error_detail = detail;
    this.running = false;
    this.#controller.abort();
  }

  status() {
    const { running, paused, message, detail, model, switched, error, error_detail, notice, new_terms } = this;
    return { running, paused, message, detail, model, switched, error, error_detail, notice, new_terms, seconds: Math.floor((Date.now() - this.started) / 1000) };
  }
}
