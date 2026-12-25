// 在畫面出現之前就套用主題、語言和裝置，才不會先閃一下別的樣子。還沒選過語言時，跟著瀏覽器的語言
{
  const { theme = "default", font = "noto-serif-tc", language } = JSON.parse(localStorage.getItem("reading") ?? "{}");
  const browser = navigator.language.slice(0, 2);
  const root = document.documentElement;
  if (self !== top) root.style.display = "none"; // 被別的網站嵌進去時不顯示，才不會騙使用者按到這裡的按鈕
  root.dataset.theme = theme;
  root.dataset.font = font;
  root.style.setProperty("--reader-font", JSON.stringify(font));
  root.lang = language ?? (browser === "zh" ? "zh-Hant" : ["ja", "ko"].includes(browser) ? browser : "en");
  // 手機和平板沒有鍵盤，改成顯示「貼上」按鈕和觸控的說明
  const isTouch = matchMedia("(pointer: coarse)").matches;
  root.classList.toggle("touch", isTouch);
  root.classList.toggle("ios", isTouch && /iPhone|iPad|Mac/.test(navigator.userAgent)); // iPad 會自稱是 Mac
}
