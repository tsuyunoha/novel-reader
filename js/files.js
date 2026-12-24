// 把檔案存到使用者的裝置
import { isTouch } from "./device.js";
import { element } from "./dom.js";

// 回傳有沒有存成功。手機打開分享選單，可以存到 iCloud、Google 雲端硬碟或傳到別的裝置；不支援時存到「下載」
export async function saveFile({ name, content }) {
  const file = new File([content], name, { type: content.type });
  if (isTouch && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return true;
    } catch (error) {
      if (error.name === "AbortError") return false; // 使用者關掉了分享選單
    }
  }
  const url = URL.createObjectURL(file);
  element("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}
