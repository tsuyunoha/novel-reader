// 設定：字型、大小、每行字數、圖片大小、主題。選擇記在瀏覽器裡。
import { changeLanguage, language, t } from "./i18n.js";
import { api } from "./api.js";
import { isNarrow } from "./device.js";
import { $, element } from "./dom.js";

// picture 是圖片佔螢幕寬度的百分比，100 會頂到左右邊。null 是自動，不超出內文的寬度和螢幕的高度
const DEFAULTS = { size: isNarrow ? 20 : 24, width: 34, picture: null, bold: false, font: "noto-serif-tc", theme: "default" };
let settings = { ...DEFAULTS, ...JSON.parse(localStorage.getItem("reading") ?? "{}") };
let imported = []; // 匯入的字型檔名
const faces = new Map(); // 匯入的字型檔名 → FontFace

const bundled = [...document.querySelectorAll("#fonts button")].map((button) => button.dataset.font);
const familyOf = (font) => (bundled.includes(font) ? font : `imported ${font}`);

function apply() {
  const root = document.documentElement;
  root.dataset.theme = settings.theme;
  root.dataset.font = settings.font;
  document.querySelector("meta[name=theme-color]").content = getComputedStyle(document.body).backgroundColor; // 手機狀態列的顏色
  root.style.setProperty("--font-size", settings.size);
  root.style.setProperty("--line-width", settings.width);
  root.style.setProperty("--reader-weight", settings.bold ? 700 : 400);
  root.style.setProperty("--reader-font", JSON.stringify(familyOf(settings.font)));
  root.classList.toggle("sized-pictures", settings.picture !== null);
  root.classList.toggle("full-pictures", settings.picture === 100);
  root.style.setProperty("--picture-size", settings.picture ?? 0);
  $("font-size").value = settings.size;
  $("line-width").value = settings.width;
  $("picture-size").value = settings.picture ?? (isNarrow ? 90 : 50);
  $("bold").checked = settings.bold;
  $("font-size-value").textContent = settings.size;
  $("line-width-value").textContent = t("{0} 字", settings.width);
  $("picture-size-value").textContent = settings.picture === null ? t("自動") : settings.picture === 100 ? t("滿") : `${settings.picture}%`;
  for (const button of document.querySelectorAll("[data-font]")) button.ariaPressed = button.dataset.font === settings.font;
  for (const button of document.querySelectorAll("#themes button")) button.ariaPressed = button.dataset.theme === settings.theme;
  for (const button of document.querySelectorAll("#languages button")) button.ariaPressed = button.dataset.language === language;
}

function change(values) {
  settings = { ...settings, ...values };
  localStorage.setItem("reading", JSON.stringify(settings));
  apply();
}

async function useFont(font) {
  $("font-error").textContent = "";
  try {
    if (imported.includes(font)) await register(font); // 檔案壞掉時會失敗
    change({ font });
  } catch {
    $("font-error").textContent = t("「{0}」無法使用，請換一個字型檔。", font);
  }
}

function listImported() {
  $("imported-fonts").replaceChildren(...imported.map((name) => {
    const label = element("span", { textContent: name.replace(/\.\w+$/, "") });
    label.style.fontFamily = JSON.stringify(familyOf(name));
    const button = element("button", { type: "button", title: name, onclick: () => useFont(name) }, label);
    button.dataset.font = name;
    return button;
  }));
}

// 載入匯入的字型檔。檔案很大，所以用到時才載入
async function register(name) {
  if (faces.has(name)) return;
  const face = new FontFace(JSON.stringify(familyOf(name)), await api.readFont(name));
  await face.load();
  faces.set(name, face);
  document.fonts.add(face);
}

// 設定和書庫在同一個位置輪流顯示，按同一個齒輪切換
export function showPreferences(open) {
  $("preferences").hidden = $("preferences-title").hidden = !open;
  $("books").hidden = $("toggle-manage").hidden = open;
  $("toggle-preferences").setAttribute("aria-expanded", open);
  if (open) for (const name of imported) register(name).catch(() => {}); // 按鈕上的名稱用字型本身顯示
}

// 匯入全部小說：這台裝置還沒調整過設定時，才使用檔案裡的設定。語言和畫面大小有關的設定不帶過來
export function adoptSettings({ bold, font, theme }) {
  if (!localStorage.getItem("reading")) change({ bold, font, theme });
}

export async function startPreferences() {
  imported = await api.listFonts();
  listImported();
  apply();
  for (const button of document.querySelectorAll("#fonts button")) button.onclick = () => useFont(button.dataset.font);
  for (const button of document.querySelectorAll("#themes button")) button.onclick = () => change({ theme: button.dataset.theme });
  for (const button of document.querySelectorAll("#languages button")) {
    button.onclick = async () => {
      await changeLanguage(button.dataset.language);
      change({ language });
    };
  }
  $("font-size").oninput = () => change({ size: Number($("font-size").value) });
  $("line-width").oninput = () => change({ width: Number($("line-width").value) });
  $("picture-size").oninput = () => change({ picture: Number($("picture-size").value) });
  // 螢幕的寬度，不含捲軸
  const main = document.querySelector("main");
  new ResizeObserver(() => main.style.setProperty("--screen", `${main.clientWidth}px`)).observe(main);
  $("bold").onchange = () => change({ bold: $("bold").checked });
  $("import-font").onclick = () => $("font-file").click();
  $("reset-reading").onclick = () => change(DEFAULTS);
  $("font-file").onchange = async () => {
    const [file] = $("font-file").files;
    $("font-file").value = "";
    try {
      const font = await api.saveFont(file.name, await file.arrayBuffer());
      if (!imported.includes(font)) imported.push(font);
      if (faces.has(font)) document.fonts.delete(faces.get(font)); // 重新匯入同名的檔案時要換成新的內容
      faces.delete(font);
      listImported();
      apply();
      await useFont(font);
    } catch (error) {
      $("font-error").textContent = error.message;
    }
  };
  // 選過的字型可能已經拿掉或刪除
  if (![...bundled, ...imported].includes(settings.font)) change({ font: DEFAULTS.font });
  if (imported.includes(settings.font)) await register(settings.font).catch(() => {});
  await Promise.race([
    document.fonts.load(`1em ${JSON.stringify(familyOf(settings.font))}`, "字").catch(() => {}),
    new Promise((resolve) => setTimeout(resolve, 3000)),
  ]);
}

apply();
