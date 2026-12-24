// 訊息會直接顯示給使用者的錯誤
export class UserError extends Error {}

// 只和這一話的內容有關的錯誤，其他話仍然可以繼續翻譯
export class ChapterError extends UserError {}

// 連不上、逾時，或收到看不懂的回應
export class NetworkError extends Error {
  constructor(message, isTimeout = false) {
    super(message);
    this.isTimeout = isTimeout;
  }
}

export class HttpError extends NetworkError {
  constructor(status, body) {
    super(`HTTP ${status}`);
    this.status = status;
    this.body = body; // 回應裡的 error 物件，沒有時是 {}
  }
}

// 使用者按了暫停
export class Cancelled extends Error {}
