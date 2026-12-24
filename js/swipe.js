// 用手指滑，或用滑鼠按住拖曳：「新增與管理」左右換頁，其他頁面滑出或收起書庫
import { isIos } from "./device.js";
import { $ } from "./dom.js";

const SLOP = 8; // 移動幾 px 之後才決定是左右滑還是上下捲
const FAR = 60; // 滑過多遠就換頁
const EDGE = 24; // iPhone 從螢幕邊緣多近開始滑，會變成回上一頁
const FLICK = 0.4; // 滑得夠快時不用滑那麼遠（px／毫秒）
const HOLD = { mouse: 300, touch: 450 }; // 按住超過這個時間（毫秒）才移動，是要選取文字
// 從這些地方開始的不算滑動。手指在還沒點進去的欄位上可以滑，正在輸入的才要留給選字
const IGNORED = { mouse: "input, select, textarea, dialog, [data-drag]", touch: "input[type=range], :focus, dialog, [data-drag]" };

const root = document.documentElement;
const main = document.querySelector("main");
const nav = $("nav");
const isStill = matchMedia("(prefers-reduced-motion: reduce)");
let hooks; // {go, setNav}
let drag = null; // {target, x, y, time, last, hold, dx, speed, action}
let isBusy = false; // 正在播放換頁的動畫
let isSwiped = false; // 剛滑完，接著的 click 不算

// 切到別的 App 時動畫會停住，所以最多等到該結束的時間，才不會一直不能滑
const finish = (animation, duration) => Promise.race([animation.finished.catch(() => {}), new Promise((resolve) => setTimeout(resolve, duration + 200))]);
const play = (node, frames, duration, easing = "ease-out") => finish(node.animate(frames, { duration: isStill.matches ? 0 : duration, easing }), duration);
const at = (x, opacity = 1) => ({ transform: `translateX(${x}px)`, opacity });

// 沒有下一頁時越拉越緊
const stretch = (dx) => Math.sign(dx) * 90 * (1 - Math.exp(-Math.abs(dx) / 180));

function dragTabs() {
  const tabs = [...document.querySelectorAll(".tabs a")];
  const index = tabs.findIndex((tab) => tab.hasAttribute("aria-current"));
  const section = $(`view-${tabs[index].hash.slice(1)}`);
  const nextOf = (dx) => tabs[index + (dx < 0 ? 1 : -1)];
  let x = 0;
  return {
    move(dx) {
      x = nextOf(dx) ? dx : stretch(dx);
      section.style.transform = `translateX(${x}px)`;
    },
    async end(dx, isFar) {
      const next = isFar && nextOf(dx);
      const side = Math.sign(dx) * main.clientWidth * 0.4;
      section.style.transform = "";
      // 放開後稍微超過原位再停下來
      if (!next) return play(section, [at(x), { ...at(-x * 0.15), offset: 0.55 }, at(0)], 380);
      const leaving = section.animate([at(x), at(side, 0)], { duration: isStill.matches ? 0 : 120, easing: "ease-in", fill: "forwards" });
      await finish(leaving, 120);
      await hooks.go(next.hash);
      leaving.cancel();
      main.scrollTop = 0;
      await play($(`view-${next.hash.slice(1)}`), [at(-side, 0), at(0)], 220);
    },
  };
}

function dragNav(isOpen) {
  const width = nav.offsetWidth * 1.1; // 和收起時的位置相同
  const start = isOpen ? 0 : -width;
  nav.style.transition = "none";
  nav.style.visibility = "visible";
  return {
    move(dx) {
      nav.style.translate = `${Math.min(Math.max(start + dx, -width), 0)}px 0`;
    },
    end(dx, isFar) {
      nav.style.transition = "";
      nav.getBoundingClientRect(); // 先套用現在的位置，才會從這裡滑過去
      if (isFar) hooks.setNav(!isOpen);
      nav.style.translate = nav.style.visibility = "";
    },
  };
}

// 這次滑動要做什麼。沒有事可做時回傳 null
function choose(target, dx) {
  const isOpen = !nav.classList.contains("closed");
  const isManaging = !$("manage").hidden;
  if (isManaging && !target.closest("nav, #nav-shade")) return dragTabs();
  return isOpen === dx < 0 ? dragNav(isOpen) : null;
}

// 手指用觸控事件，滑鼠用指標事件。手指要能在一開始就攔下瀏覽器的捲動，否則 iPhone 會中途取消滑動
const canStart = (target, type) => !isBusy && !target.closest(IGNORED[type]) && target.closest("main, nav, #nav-shade") && !document.querySelector("dialog[open]");

function start(target, { clientX: x, clientY: y }, time, type) {
  drag = canStart(target, type) ? { target, x, y, time, last: time, hold: HOLD[type], dx: 0, speed: 0, action: null } : null;
}

// 回傳這次移動是不是左右滑
function move({ clientX, clientY }, time) {
  const dx = clientX - drag.x;
  const dy = clientY - drag.y;
  if (!drag.action) {
    if (Math.hypot(dx, dy) < SLOP) return Math.abs(dx) > Math.abs(dy);
    const isHeld = time - drag.time > drag.hold;
    const action = !isHeld && Math.abs(dx) > Math.abs(dy) ? choose(drag.target, dx) : null;
    if (!action) {
      drag = null;
      return false;
    }
    drag.action = action;
    root.classList.add("swiping");
    getSelection().removeAllRanges();
  }
  const passed = time - drag.last;
  if (passed > 0) drag.speed = drag.speed * 0.4 + ((dx - drag.dx) / passed) * 0.6;
  drag.last = time;
  drag.dx = dx;
  drag.action.move(dx);
  return true;
}

async function end(time) {
  const { action, dx, speed, last } = drag ?? {};
  drag = null;
  if (!action) return;
  isSwiped = true;
  setTimeout(() => { isSwiped = false; }, 50); // click 會緊接著放開
  const isQuick = time - last < 80 && Math.abs(speed) > FLICK;
  const isSame = Math.sign(speed) === Math.sign(dx); // 又滑回去，是不想換了
  isBusy = true;
  try {
    await action.end(dx, isQuick ? isSame : Math.abs(dx) > FAR);
  } finally {
    isBusy = false;
    root.classList.remove("swiping");
  }
}

// 書庫打開時只能捲動書庫裡的清單，後面的內文不能跟著動
function canScroll(target) {
  if (nav.classList.contains("closed")) return true;
  const list = target.closest("#books, #preferences");
  return Boolean(list) && list.scrollHeight > list.clientHeight;
}

function watchTouch() {
  let target = null;
  const options = { passive: false };
  document.addEventListener("touchstart", (event) => {
    isSwiped = false;
    const [touch] = event.touches;
    target = event.touches.length === 1 ? event.target : null; // 兩指是放大
    if (!target) {
      if (drag?.action) end(event.timeStamp);
      drag = null;
      return;
    }
    start(target, touch, event.timeStamp, "touch");
    // iPhone 從螢幕左邊滑是回上一頁，會和滑出書庫衝突
    const isEdge = isIos && drag && touch.clientX < EDGE && !target.closest("a, button");
    if (isEdge && nav.classList.contains("closed") && event.cancelable) event.preventDefault();
  }, options);
  document.addEventListener("touchmove", (event) => {
    if (!target) return;
    const isSideways = drag && move(event.touches[0], event.timeStamp);
    if ((isSideways || !canScroll(target)) && !target.closest("dialog, input[type=range], :focus") && event.cancelable) event.preventDefault();
  }, options);
  document.addEventListener("touchend", (event) => end(event.timeStamp));
  document.addEventListener("touchcancel", (event) => end(event.timeStamp));
}

function watchMouse() {
  let id = null;
  addEventListener("pointerdown", (event) => {
    if (event.pointerType !== "mouse" || event.button) return;
    isSwiped = false;
    id = event.pointerId;
    start(event.target, event, event.timeStamp, "mouse");
  });
  addEventListener("pointermove", (event) => {
    if (!drag || event.pointerId !== id) return;
    const wasMoving = drag.action;
    move(event, event.timeStamp);
    if (drag?.action && !wasMoving) main.setPointerCapture(id); // 拖到視窗外面放開也收得到
  });
  for (const name of ["pointerup", "pointercancel"]) addEventListener(name, (event) => { if (event.pointerId === id) end(event.timeStamp); });
  addEventListener("dragstart", (event) => { if (drag) event.preventDefault(); }); // 不要拖出連結或圖片
}

// 要比其他的 click 監聽更早，所以載入時就登記
addEventListener("click", (event) => {
  if (!isSwiped) return;
  isSwiped = false;
  event.preventDefault();
  event.stopImmediatePropagation();
}, true);

export function startSwipe(options) {
  hooks = options;
  watchTouch();
  watchMouse();
}
