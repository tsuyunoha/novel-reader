// 匯出全部、匯入、匯出或刪除一部小說，以及太久沒匯出的提醒
import { t, translateMessage } from "./i18n.js";
import { api } from "./api.js";
import { $ } from "./dom.js";
import { saveFile } from "./files.js";
import { adoptSettings } from "./preferences.js";
import { isSyncing } from "./sync.js";

export async function showReminder() {
  const { days, isDue } = await api.readBackupStatus();
  $("backup-reminder").hidden = !isDue || isSyncing(); // 自動同步時已經有另一份
  $("backup-reminder").textContent = days === null ? t("小說只存在這台裝置，按這裡設定免費同步") : t("已經 {0} 天沒有匯出小說，按這裡存一份", days);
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

export function startBackup({ guard, toast, onOpened }) {
  $("backup").onclick = guard(async () => {
    $("backup").disabled = true;
    try {
      const backup = await api.createBackup({
        reading: JSON.parse(localStorage.getItem("reading") ?? "{}"),
        place: JSON.parse(localStorage.getItem("last-read") ?? "null"),
      });
      if (!await saveFile(backup)) return;
      await api.markBackup(backup.mark);
      toast(t("已匯出成「{0}」。", backup.name));
      await showReminder();
      $("backup-status").textContent = t("今天已經匯出過。");
    } finally {
      $("backup").disabled = false;
    }
  });

  const restore = guard(async (event) => {
    const files = [...event.target.files];
    event.target.value = "";
    if (!files.length) return;
    toast(t("正在匯入…"));
    const { packs, texts, skipped, locked } = await api.openFiles(files);
    await onOpened({ packs, texts });
    if (locked.length) toast(translateMessage(locked[0]));
    else if (skipped.length) toast(t("有 {0} 個檔案讀不出小說，沒有匯入：{1}", skipped.length, skipped.slice(0, 3).join("、")));
  });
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

  $("export-close").onclick = () => $("export-dialog").close();
  for (const button of $("export-dialog").querySelectorAll("[value]")) {
    button.onclick = guard(async () => {
      $("export-dialog").close();
      await saveFile(await api.exportBook(exported, button.value));
    });
  }
}

// 匯入時採用檔案裡的閱讀設定和讀到的位置
export function adoptPreferences({ reading, place }) {
  adoptSettings(reading);
  adoptPlace(place);
}

// 書名下面的「匯出」和「刪除」

let exported = ""; // 正在選格式的小說

export function askExport({ id, title }) {
  exported = id;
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
