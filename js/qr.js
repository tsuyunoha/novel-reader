// QR 碼：讓手機打開安裝的網址，以及把同步的鑰匙從電腦傳到手機。兩個函式庫只有用到時才載入
import { element } from "./dom.js";

export const KEY_PREFIX = "novel-reader:"; // 用來確認拍到的是同步的鑰匙
// 依序在這些範圍裡找：[只看中間多大一塊, 縮放成多大]。只看中間時 QR 碼會變大，離得遠也讀得到
const CAMERA_VIEWS = [[.5, 900], [1, 1300], [.3, 900], [.5, 1300]];
const PHOTO_VIEWS = [[1, 900], [1, 1500], [.5, 900], [.5, 1500], [.3, 900], [1, 600]];

// level 是容錯的程度，內容很長時用 L，格子才不會太小
export async function drawCode(text, level = "M") {
  const { default: qrcode } = await import("./vendor/qrcode.js");
  const code = qrcode(0, level);
  code.addData(text);
  code.make();
  const box = element("div");
  box.innerHTML = code.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
  return box.firstElementChild;
}

export const readKey = (text) => text?.startsWith(KEY_PREFIX) ? text.slice(KEY_PREFIX.length) : null;

// 在圖片或相機畫面的中間找 QR 碼。read(文字) 回傳要的內容，不是要找的 QR 碼時回傳 null
function search(jsQR, canvas, source, [part, size], read) {
  const fullWidth = source.videoWidth ?? source.width;
  const fullHeight = source.videoHeight ?? source.height;
  const side = Math.max(fullWidth, fullHeight) * part;
  const [width, height] = [Math.min(fullWidth, side), Math.min(fullHeight, side)];
  const scale = Math.min(size / Math.max(width, height), 2);
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.imageSmoothingQuality = "high"; // 拍螢幕會有細紋，縮小時要平均，不然會認不出來
  context.drawImage(source, (fullWidth - width) / 2, (fullHeight - height) / 2, width, height, 0, 0, canvas.width, canvas.height);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  return read(jsQR(data, canvas.width, canvas.height, { inversionAttempts: "dontInvert" })?.data);
}

// 從照片讀出 QR 碼，找不到時回傳 null
export async function readPhoto(photo, read) {
  const { default: jsQR } = await import("./vendor/jsqr.js");
  const image = await createImageBitmap(photo);
  const canvas = element("canvas");
  for (const view of PHOTO_VIEWS) {
    const found = search(jsQR, canvas, image, view, read);
    if (found) return found;
  }
  return null;
}

// 回傳一個函式，每次看一眼相機的畫面，讀到就回傳。Android 內建的辨識比較快，沒有時才用函式庫
export async function createReader(read) {
  const { default: jsQR } = await import("./vendor/jsqr.js");
  let detector = null;
  try {
    if ((await BarcodeDetector.getSupportedFormats()).includes("qr_code")) detector = new BarcodeDetector({ formats: ["qr_code"] });
  } catch { /* 這個瀏覽器沒有內建 */ }
  const canvas = element("canvas");
  let turn = 0;
  return async (video) => {
    if (!video.videoWidth) return null;
    if (detector) {
      try {
        for (const { rawValue } of await detector.detect(video)) if (read(rawValue)) return read(rawValue);
      } catch {
        detector = null;
      }
    }
    turn += 1;
    return search(jsQR, canvas, video, CAMERA_VIEWS[turn % CAMERA_VIEWS.length], read);
  };
}
