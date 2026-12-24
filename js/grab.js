// 「複製這一話」的書籤：使用者在小說網頁按下後，複製整頁。iPhone 的網頁沒有全選，只能這樣做
import { t } from "./i18n.js";
import { $ } from "./dom.js";

export const MARK = "novel-reader:"; // 剪貼簿的內容是書籤複製的

// 在小說網頁上執行，所以不能用到這個檔案的其他東西。瀏覽器不讓書籤直接複製時，改成顯示一個按鈕
function grab(mark, labels) {
  const page = document.body.cloneNode(true);
  for (const node of page.querySelectorAll("script,style,noscript,iframe,img,svg,form")) node.remove();
  for (const link of page.querySelectorAll("a[href]")) link.setAttribute("href", link.href);
  const data = mark + "\n" + JSON.stringify({ html: page.innerHTML, text: document.body.innerText });
  const copy = () => {
    let isSet = false;
    const fill = (event) => {
      event.clipboardData.setData("text/plain", data);
      event.preventDefault();
      event.stopImmediatePropagation();
      isSet = true;
    };
    const selection = getSelection();
    selection.selectAllChildren(document.body);
    addEventListener("copy", fill, true);
    const isDone = document.execCommand("copy");
    removeEventListener("copy", fill, true);
    selection.removeAllRanges();
    return isSet && isDone;
  };
  document.getElementById("novel-reader-copy")?.remove();
  const button = document.createElement("button");
  button.id = "novel-reader-copy";
  button.type = "button";
  Object.assign(button.style, {
    position: "fixed", zIndex: 2147483647, left: "5%", right: "5%", bottom: "15%", width: "90%", padding: "20px", border: "0",
    borderRadius: "16px", background: "#4f7f62", color: "#fff", font: "600 20px/1.5 sans-serif", boxShadow: "0 4px 24px rgba(0,0,0,.4)",
  });
  const finish = () => {
    button.textContent = labels.done;
    setTimeout(() => button.remove(), 4000);
  };
  button.textContent = labels.copy;
  button.onclick = () => { if (copy()) finish(); };
  const isCopied = copy();
  document.body.append(button);
  if (isCopied) finish();
}

const makeCode = () => `javascript:${encodeURIComponent(`(${grab})(${JSON.stringify(MARK)},${JSON.stringify({
  copy: t("按這裡複製這一話"), done: t("已複製。回到輕小說閱讀器貼上"),
})})`)}`;

// 書籤複製的內容，整理成和一般複製相同的樣子
export function unpack(clipboard) {
  const text = clipboard.getData("text/plain");
  if (!text.startsWith(MARK)) return clipboard;
  try {
    const data = JSON.parse(text.slice(MARK.length));
    return { getData: (type) => String((type === "text/html" ? data.html : data.text) ?? "") };
  } catch {
    throw new Error(t("複製的內容不完整，請回到小說網頁再複製一次。"));
  }
}

export function startGrab(toast) {
  const link = $("grab-link");
  const update = () => { link.href = makeCode(); };
  update();
  addEventListener("translated", update);
  link.onclick = (event) => {
    event.preventDefault();
    toast(t("請按住這個按鈕，拖到瀏覽器上方的書籤列。"));
  };
  $("grab-copy").onclick = async () => {
    await navigator.clipboard.writeText(makeCode());
    toast(t("已複製，請照下一步貼到書籤的網址。"));
  };
}
