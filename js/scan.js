// 用相機即時掃描 QR 碼，對到同步的鑰匙就自動結束
import { $ } from "./dom.js";
import { createReader } from "./qr.js";

const PAUSE = 60; // 每看一次畫面後休息一下，手機才不會發燙、預覽也才會順
const CAMERA = { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } };

const wait = (time) => new Promise((resolve) => setTimeout(resolve, time));

// 回傳 {key}，或 {isPhoto: true} 表示改用拍照。取消時兩個都沒有
export async function scanKey() {
  const dialog = $("scan-dialog");
  const video = $("scan-video");
  const result = {};
  let stream;
  const closed = new Promise((resolve) => dialog.addEventListener("close", resolve, { once: true }));
  const leave = () => { if (document.hidden && stream) dialog.close(); }; // 切到別的 App 時要放開相機
  $("scan-close").onclick = () => dialog.close();
  $("scan-photo").onclick = () => {
    result.isPhoto = true;
    dialog.close();
  };
  $("scan-hint").hidden = video.hidden = false;
  $("scan-failed").hidden = true;
  dialog.showModal();
  document.addEventListener("visibilitychange", leave);
  try {
    const reader = createReader();
    stream = await navigator.mediaDevices.getUserMedia({ video: CAMERA, audio: false });
    if (dialog.open) {
      video.srcObject = stream;
      await video.play();
    }
    while (dialog.open) {
      const key = await (await reader)(video);
      if (key && dialog.open) {
        result.key = key;
        dialog.close();
      }
      await wait(PAUSE);
    }
  } catch {
    // 沒有相機、不允許使用，或正被別的 App 使用
    $("scan-hint").hidden = video.hidden = true;
    $("scan-failed").hidden = false;
  }
  await closed;
  document.removeEventListener("visibilitychange", leave);
  for (const track of stream?.getTracks() ?? []) track.stop();
  video.srcObject = null;
  return result;
}
