// 閱讀時的方向鍵：上下移動一段，左右換前後話，並短暫記住每一話讀到哪裡
import { $ } from "./dom.js";

const main = document.querySelector("main");
const KEEP = 1; // 移動後留在畫面上的行數，才知道剛才讀到哪裡
const DURATION = 200; // 移動一段的時間（毫秒）。一次移動很多，時間長了反而容易頭暈
const REMEMBER = 30 * 60 * 1000; // 位置記住多久（毫秒）

let moving = null; // 正在移動時是 {frame, queued}

export function stopMoving() {
  if (moving) cancelAnimationFrame(moving.frame);
  moving = null;
}

// 畫面上完整看得到的每一行文字的位置
function visibleLines(top, bottom) {
  const lines = [];
  for (const paragraph of $("read-body").children) {
    const box = paragraph.getBoundingClientRect();
    if (box.bottom <= top || box.top >= bottom || !paragraph.textContent.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    // 文字的範圍比行高小，上下各補一半才是整行
    const height = parseFloat(getComputedStyle(paragraph).lineHeight);
    for (const { top: y, height: size } of range.getClientRects()) {
      const start = y - (height - size) / 2;
      if (start >= top - 1 && start + height <= bottom + 1) lines.push({ top: start, bottom: start + height });
    }
  }
  return lines;
}

// 往下時，畫面最下面的一行移到最上面；往上時相反。對齊整行，最上面才不會出現半行字
function distanceTo(direction) {
  const { top, bottom } = main.getBoundingClientRect();
  const lines = visibleLines(top, bottom);
  const line = lines.at(direction > 0 ? -KEEP : KEEP - 1);
  const distance = !line ? 0 : direction > 0 ? line.top - top : bottom - line.bottom;
  // 標題或結尾附近沒有幾行內文時，就移動大約一個畫面
  return distance > main.clientHeight / 2 ? distance : main.clientHeight * 0.8;
}

// 平順地加速再減速，到定點就停。位置對齊螢幕的像素，文字才不會抖動
function moveOnce(direction) {
  if (moving) {
    moving.queued = direction; // 還在移動時最多再記一次，連按也不會越來越快
    return;
  }
  const distance = distanceTo(direction);
  const from = main.scrollTop;
  const to = Math.min(Math.max(from + direction * distance, 0), main.scrollHeight - main.clientHeight);
  if (Math.abs(to - from) < 1) return;
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    main.scrollTop = to;
    return;
  }
  const state = { frame: 0, queued: 0 };
  moving = state;
  let start;
  const tick = (now) => {
    start ??= now;
    const progress = Math.min((now - start) / DURATION, 1);
    const eased = (1 - Math.cos(Math.PI * progress)) / 2;
    main.scrollTop = Math.round((from + (to - from) * eased) * devicePixelRatio) / devicePixelRatio;
    if (progress < 1) {
      state.frame = requestAnimationFrame(tick);
      return;
    }
    moving = null;
    if (state.queued) moveOnce(state.queued);
  };
  state.frame = requestAnimationFrame(tick);
}

// 使用者自己捲動時，把控制權還給使用者
for (const name of ["wheel", "touchstart", "pointerdown"]) addEventListener(name, stopMoving, { passive: true });

// 記住每一話讀到哪一段。用段落而不是高度，改了字體大小也找得回來
const places = new Map();

export function rememberPlace(key) {
  const top = main.getBoundingClientRect().top;
  const lines = [...$("read-body").children];
  const index = lines.findIndex((line) => line.getBoundingClientRect().bottom > top);
  if (main.scrollTop < 1 || index < 0) places.delete(key);
  else places.set(key, { index, offset: lines[index].getBoundingClientRect().top - top, time: Date.now() });
}

// 捲到之前讀到的地方；沒有記錄或已經過了太久就從頭開始
export function restorePlace(key) {
  main.scrollTop = 0;
  const place = places.get(key);
  const line = place && Date.now() - place.time < REMEMBER && $("read-body").children[place.index];
  if (line) main.scrollTop = line.getBoundingClientRect().top - main.getBoundingClientRect().top - place.offset;
}

export const forgetPlaces = () => places.clear();

// 最後讀到哪裡，關掉閱讀器之後也記得，下次打開時直接回到那裡
export function saveLastPlace(key) {
  rememberPlace(key);
  localStorage.setItem("last-read", JSON.stringify({ key, time: Date.now(), ...places.get(key) }));
}

export function loadLastPlace() {
  const { key = "", index, offset } = JSON.parse(localStorage.getItem("last-read") ?? "{}");
  if (index !== undefined) places.set(key, { index, offset, time: Date.now() });
  return key;
}

export const readLastPlace = () => JSON.parse(localStorage.getItem("last-read") ?? "null");
export const adoptLastPlace = (place) => localStorage.setItem("last-read", JSON.stringify(place));

export function startKeys(onEdge) {
  addEventListener("keydown", (event) => {
    if ($("view-read").hidden || document.querySelector("dialog[open]")) return;
    if (event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return;
    if (event.target.closest("input:not([type=checkbox]), textarea, select")) return;
    const direction = { ArrowUp: -1, ArrowDown: 1 }[event.key];
    const pager = { ArrowLeft: "previous", ArrowRight: "next" }[event.key];
    if (!direction && !pager) return;
    event.preventDefault();
    if (event.repeat) return; // 按住不放只算一次，不會一直衝過頭
    if (direction) moveOnce(direction);
    else if ($(pager).hidden) onEdge(pager === "next" ? "已經是最後一話。" : "已經是第一話。");
    else $(pager).click();
  });
}
