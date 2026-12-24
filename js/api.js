// 頁面呼叫功能的入口：把錯誤訊息換成介面的語言
import { backend } from "./backend/index.js";
import { translateMessage } from "./i18n.js";

export const api = Object.fromEntries(Object.entries(backend).map(([name, action]) => [name, async (...values) => {
  try {
    return await action(...values);
  } catch (error) {
    throw Object.assign(new Error(translateMessage(error.message)), { detail: error.detail, books: error.books, place: error.place, isOffline: error.isOffline });
  }
}]));
