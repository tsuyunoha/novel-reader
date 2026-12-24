// 備份：全部備份、還原、匯出或刪除一部小說，以及太久沒備份的提醒
import { t } from "./i18n.js";
import { api } from "./api.js";
import { isTouch } from "./device.js";
import { $, element } from "./dom.js";
import { saveFile } from "./files.js";
import { adoptSettings } from "./preferences.js";
import { isSyncing } from "./sync.js";

export async function showReminder() {
  const { days, isDue } = await api.readBackupStatus();
  $("backup-reminder").hidden = !isDue || isSyncing(); // 自動同步時已經有另一份
  $("backup-reminder").textContent = days === null ? t("小說只存在這台裝置，按這裡設定免費同步") : t("已經 {0} 天沒有備份，按這裡備份", days);
}

export async function showBackup(books, selected) {
  const { days } = await api.readBackupStatus();
  $("backup-status").textContent = days === null ? t("還沒有備份過。") : days ? t("上次備份是 {0} 天前。", days) : t("今天已經備份過。");
  $("backup").disabled = !books.length;
  $("export-book").replaceChildren(...books.map((book) => element("option", { value: book.id, textContent: book.title, selected: book.id === selected })));
  $("export-form").hidden = !books.length;
}

// 較新的閱讀位置才採用
function adoptPlace(place) {
  const current = JSON.parse(localStorage.getItem("last-read") ?? "{}");
  if (place && (place.time ?? 0) > (current.time ?? 0)) localStorage.setItem("last-read", JSON.stringify(place));
}

export function startBackup({ guard, toast, onRestored, onRemoved }) {
  $("backup").onclick = guard(async () => {
    $("backup").disabled = true;
    try {
      const backup = await api.createBackup({
        reading: JSON.parse(localStorage.getItem("reading") ?? "{}"),
        place: JSON.parse(localStorage.getItem("last-read") ?? "null"),
      });
      if (!await saveFile(backup)) return;
      await api.markBackup(backup.mark);
      toast(t("已備份成「{0}」。", backup.name));
      await showReminder();
      $("backup-status").textContent = t("今天已經備份過。");
    } finally {
      $("backup").disabled = false;
    }
  });

  const restore = guard(async (event) => {
    const files = [...event.target.files];
    event.target.value = "";
    if (!files.length) return;
    toast(t("正在匯入…"));
    const { books, preferences } = await api.restore(files);
    if (preferences) {
      adoptSettings(preferences.reading);
      adoptPlace(preferences.place);
    }
    await onRestored(books);
  });
  $("restore").onclick = () => $("restore-file").click();
  $("restore-folder").onclick = () => $("restore-files").click();
  $("restore-folder").hidden = isTouch;
  $("restore-file").onchange = $("restore-files").onchange = restore;

  $("export-form").onsubmit = guard(async (event) => {
    event.preventDefault();
    await saveFile(await api.exportBook($("export-book").value, $("export-type").value));
  });
  $("remove-book").onclick = guard(async () => {
    const title = $("export-book").selectedOptions[0].textContent;
    if (!confirm(t("要刪除《{0}》的全部章節和名詞對照表嗎？刪除後無法復原。", title))) return;
    await api.removeBook($("export-book").value);
    await onRemoved();
    toast(t("已刪除《{0}》。", title));
  });
}
