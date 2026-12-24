// 用 QR 碼把同步的鑰匙從電腦傳到手機。兩個函式庫只有用到時才載入
import { element } from "./dom.js";

const PREFIX = "novel-reader:";
const SIZES = [900, 1500, 600]; // 照片縮成這些大小來找，太大反而認不出來

export async function drawCode(text) {
  const { default: qrcode } = await import("./vendor/qrcode.js");
  const code = qrcode(0, "M");
  code.addData(PREFIX + text);
  code.make();
  const box = element("div");
  box.innerHTML = code.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
  return box.firstElementChild;
}

// 從照片讀出內容，找不到時回傳 null
export async function readCode(photo) {
  const { default: jsQR } = await import("./vendor/jsqr.js");
  const image = await createImageBitmap(photo);
  for (const size of SIZES) {
    const scale = Math.min(size / Math.max(image.width, image.height), 1);
    const canvas = element("canvas", { width: Math.round(image.width * scale), height: Math.round(image.height * scale) });
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);
    const text = jsQR(data, width, height)?.data;
    if (text?.startsWith(PREFIX)) return text.slice(PREFIX.length);
  }
  return null;
}
