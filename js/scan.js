// 用相機即時掃描 QR 碼，對到就自動結束
import { $ } from "./dom.js";
import { t } from "./i18n.js";
import { createReader, readPhoto } from "./qr.js";

const PAUSE = 60; // 每看一次畫面後休息一下，手機才不會發燙、預覽也才會順
const CAMERA = { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } };

const wait = (time) => new Promise((resolve) => setTimeout(resolve, time));

// 改用拍照。取消時回傳 null
function askPhoto(read) {
  const input = $("scan-file");
  return new Promise((resolve, reject) => {
    input.oncancel = () => resolve(null);
    input.onchange = async () => {
      const [photo] = input.files;
      input.value = "";
      if (!photo) return resolve(null);
      try {
        const found = await readPhoto(photo, read);
        if (!found) throw new Error(t("照片裡找不到 QR 碼。請對準 QR 碼，再拍一次。"));
        resolve(found);
      } catch (error) {
        reject(error);
      }
    };
    input.click();
  });
}

// read(文字) 判斷是不是要找的 QR 碼。回傳讀到的內容，取消時回傳 null
export async function scan(read) {
  const dialog = $("scan-dialog");
  const video = $("scan-video");
  let found = null;
  let photo = null;
  let stream;
  const closed = new Promise((resolve) => dialog.addEventListener("close", resolve, { once: true }));
  const leave = () => { if (document.hidden && stream) dialog.close(); }; // 切到別的 App 時要放開相機
  $("scan-close").onclick = () => dialog.close();
  $("scan-photo").onclick = () => {
    photo = askPhoto(read); // 要在按下的當時打開，瀏覽器才允許
    dialog.close();
  };
  $("scan-hint").hidden = video.hidden = false;
  $("scan-failed").hidden = true;
  dialog.showModal();
  document.addEventListener("visibilitychange", leave);
  try {
    const reader = createReader(read);
    stream = await navigator.mediaDevices.getUserMedia({ video: CAMERA, audio: false });
    if (dialog.open) {
      video.srcObject = stream;
      await video.play();
    }
    while (dialog.open) {
      const text = await (await reader)(video);
      if (text && dialog.open) {
        found = text;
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
  return photo ?? found;
}
