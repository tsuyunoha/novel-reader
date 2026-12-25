// 匯出全部、匯入、匯出或刪除一部小說，以及太久沒匯出的提醒
import { t, translateMessage } from "./i18n.js";
import { api } from "./api.js";
import { $ } from "./dom.js";
import { saveFile } from "./files.js";
import { adoptSettings } from "./preferences.js";
import { showShare } from "./share.js";
import { isBackedUp, isSyncing } from "./sync.js";

export async function showReminder() {
  const { days, isDue } = await api.readBackupStatus();
  $("backup-reminder").hidden = !isDue || isBackedUp(); // 自動同步時已經有另一份
  $("backup-reminder").textContent = days === null ? t("小說只存在這台裝置，按這裡設定自動同步") : t("已經 {0} 天沒有匯出小說，按這裡存一份", days);
}

export async function showBackup(books) {
  const { days } = await api.readBackupStatus();
  $("backup-status").textContent = days === null ? t("還沒有匯出過。") : days ? t("上次匯出是 {0} 天前。", days) : t("今天已經匯出過。");
  $("backup").disabled = !books.length;
}

// 較新的閱讀位置才採用
function adoptPlace(place) {
  const current = JSON.parse(localStorage.getItem("last-read") ?? "{}");
  if (place && (place.time ?? 0) > (current.time ?? 0)) localStorage.setItem("last-read", JSON.stringify(place));
}

// 拖進來的檔案和資料夾，回傳全部的檔案。資料夾裡的檔案記下路徑，和選擇資料夾時相同
async function readDropped(transfer) {
  const list = async (entry) => {
    if (entry.isFile) {
      const file = await new Promise((resolve, reject) => { entry.file(resolve, reject); });
      if (entry.fullPath.lastIndexOf("/") > 0) Object.defineProperty(file, "webkitRelativePath", { value: entry.fullPath.slice(1) });
      return [file];
    }
    const reader = entry.createReader();
    const inner = [];
    // 一次最多給 100 個，要讀到沒有為止
    for (;;) {
      const part = await new Promise((resolve, reject) => { reader.readEntries(resolve, reject); });
      if (!part.length) break;
      inner.push(...part);
    }
    return (await Promise.all(inner.map(list))).flat();
  };
  const files = [...transfer.files];
  const entries = [...transfer.items].map((item) => item.webkitGetAsEntry?.()).filter(Boolean);
  return entries.length ? (await Promise.all(entries.map(list))).flat() : files;
}

// 檔案拖到畫面上任何地方都可以匯入，也避免瀏覽器離開這一頁去打開檔案
function watchDrop(onDrop) {
  const hasFiles = (event) => event.dataTransfer?.types.includes("Files");
  const mark = (isOver) => $("drop").classList.toggle("over", isOver);
  addEventListener("dragover", (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    mark(true);
  });
  addEventListener("dragleave", (event) => { if (!event.relatedTarget) mark(false); });
  addEventListener("drop", (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    mark(false);
    if (!document.querySelector("dialog[open]")) onDrop(event.dataTransfer);
  });
}

export function startBackup({ guard, toast, onOpened }) {
  const create = () => api.createBackup({
    reading: JSON.parse(localStorage.getItem("reading") ?? "{}"),
    place: JSON.parse(localStorage.getItem("last-read") ?? "null"),
  });
  $("backup").onclick = () => $("backup-dialog").showModal();
  $("backup-close").onclick = () => $("backup-dialog").close();
  $("backup-qr").onclick = guard(async () => {
    $("backup-dialog").close();
    await showShare(t("用 QR 碼匯入全部小說"), create);
  });
  $("backup-file").onclick = guard(async () => {
    $("backup-dialog").close();
    $("backup").disabled = true;
    try {
      const backup = await create();
      if (!await saveFile(backup)) return;
      await api.markBackup(backup.mark);
      toast(t("已匯出成「{0}」。", backup.name));
      await showReminder();
      $("backup-status").textContent = t("今天已經匯出過。");
    } finally {
      $("backup").disabled = false;
    }
  });

  const openFiles = async (files) => {
    if (!files.length) return;
    toast(t("正在匯入…"));
    const { packs, texts, skipped, locked } = await api.openFiles(files);
    await onOpened({ packs, texts });
    if (locked.length) toast(translateMessage(locked[0]));
    else if (skipped.length) toast(t("有 {0} 個檔案讀不出小說，沒有匯入：{1}", skipped.length, skipped.slice(0, 3).join("、")));
  };
  const restore = guard(async (event) => {
    const files = [...event.target.files];
    event.target.value = "";
    await openFiles(files);
  });
  watchDrop(guard(async (transfer) => {
    const reading = readDropped(transfer); // 要在事件結束前取出
    if (location.hash !== "#import") location.hash = "#import";
    await openFiles(await reading);
  }));
  // 瀏覽器的選檔視窗一次只能選檔案或只能選資料夾，所以電腦上先問是哪一種。手機不能選資料夾
  const choose = (input) => () => {
    $("restore-dialog").close();
    $(input).click();
  };
  $("restore").onclick = $("restore-zip").onclick = choose("restore-file");
  $("restore-folder").onclick = choose("restore-files");
  $("restore-any").onclick = () => $("restore-dialog").showModal();
  $("restore-close").onclick = () => $("restore-dialog").close();
  $("restore-file").onchange = $("restore-files").onchange = restore;

  $("export-qr").onclick = guard(async () => {
    $("export-dialog").close();
    await showShare(t("用 QR 碼分享《{0}》", exportedTitle), () => api.exportBook(exported, "zip"));
  });
  $("export-close").onclick = () => $("export-dialog").close();
  for (const button of $("export-dialog").querySelectorAll("[value]")) {
    button.onclick = guard(async () => {
      $("export-dialog").close();
      const file = await api.exportBook(exported, button.value);
      if (await saveFile(file)) toast(t("已匯出成「{0}」。", file.name));
    });
  }
  return openFiles;
}

// 匯入時採用檔案裡的閱讀設定和讀到的位置
export function adoptPreferences({ reading, place }) {
  adoptSettings(reading);
  adoptPlace(place);
}

// 書名下面的「匯出」和「刪除」

let exported = ""; // 正在選格式的小說
let exportedTitle = "";

export function askExport({ id, title }) {
  exported = id;
  exportedTitle = title;
  $("export-title").textContent = t("匯出《{0}》", title);
  $("export-dialog").showModal();
}

// 回傳有沒有刪除
export async function removeBook({ id, title }) {
  const question = isSyncing() ? t("要刪除《{0}》的全部章節和名詞對照表嗎？其他同步的裝置也會一起刪除，無法復原。", title) : t("要刪除《{0}》的全部章節和名詞對照表嗎？刪除後無法復原。", title);
  if (!confirm(question)) return false;
  await api.removeBook(id);
  return true;
}
