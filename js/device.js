// 分辨裝置，讓說明和按鈕符合使用者手上的裝置
export const isTouch = document.documentElement.classList.contains("touch");
export const isIos = /iPhone|iPad/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && isTouch); // iPad 會自稱是 Mac
export const isMac = /Mac/.test(navigator.userAgent) && !isIos;
export const isSafari = /Safari\//.test(navigator.userAgent) && !/Chrom|Edg|Firefox|FxiOS|CriOS/.test(navigator.userAgent);
export const isNarrow = matchMedia("(max-width: 600px)").matches; // 手機。書庫打開時會蓋住內文
export const isApp = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true; // 從主畫面或獨立視窗打開

// Mac 的快速鍵是 ⌘，不是 Ctrl
export function adaptKeys(page) {
  if (!isMac) return;
  for (const node of page.querySelectorAll("*")) {
    if (node.localName === "template") adaptKeys(node.content);
    for (const child of node.childNodes) if (child.nodeType === 3) child.data = child.data.replace(/Ctrl(?=\+|$)/g, "⌘");
  }
}
