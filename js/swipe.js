// 用手指滑，或用滑鼠按住拖曳：「新增與管理」左右換頁，其他頁面滑出或收起書庫
import { $ } from "./dom.js";

const SLOP = 10; // 移動幾 px 之後才決定是左右滑還是上下捲
const FAR = 70; // 滑過多遠就換頁
const FLICK = 0.4; // 滑得夠快時不用滑那麼遠（px／毫秒）
const HOLD = { mouse: 300, touch: 450 }; // 按住超過這個時間（毫秒）才移動，是要選取文字
const IGNORED = "input, select, textarea, dialog, [data-drag]"; // 本身要用拖曳操作的

const root = document.documentElement;
const main = document.querySelector("main");
const nav = $("nav");
const isStill = matchMedia("(prefers-reduced-motion: reduce)");
let hooks; // {go, setNav}
let drag = null; // {id, type, x, y, time, target, move, end, dx, speed}
let isBusy = false; // 正在播放換頁的動畫
let isSwiped = false; // 剛滑完，接著的 click 不算

const play = (node, frames, duration, easing = "ease-out") => node.animate(frames, { duration: isStill.matches ? 0 : duration, easing }).finished.catch(() => {});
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
      await leaving.finished;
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

function start(event) {
  isSwiped = false;
  if (!event.isPrimary || event.button || drag || isBusy) return;
  if (event.target.closest(IGNORED) || !event.target.closest("main, nav, #nav-shade") || document.querySelector("dialog[open]")) return;
  drag = { id: event.pointerId, type: event.pointerType, x: event.clientX, y: event.clientY, time: event.timeStamp, target: event.target, dx: 0, speed: 0 };
}

function move(event) {
  if (event.pointerId !== drag?.id) return;
  const dx = event.clientX - drag.x;
  const dy = event.clientY - drag.y;
  if (!drag.action) {
    if (Math.hypot(dx, dy) < SLOP) return;
    const isHeld = event.timeStamp - drag.time > (HOLD[drag.type] ?? HOLD.touch);
    const action = !isHeld && Math.abs(dx) > Math.abs(dy) * 1.3 ? choose(drag.target, dx) : null;
    if (!action) {
      drag = null;
      return;
    }
    drag.action = action;
    root.classList.add("swiping");
    getSelection().removeAllRanges();
    main.setPointerCapture(event.pointerId); // 拖到視窗外面放開也收得到
  }
  const passed = event.timeStamp - (drag.last ?? drag.time);
  if (passed > 0) drag.speed = drag.speed * 0.4 + ((dx - drag.dx) / passed) * 0.6;
  drag.last = event.timeStamp;
  drag.dx = dx;
  drag.action.move(dx);
}

async function end(event) {
  if (event.pointerId !== drag?.id) return;
  const { action, dx, speed, last } = drag;
  drag = null;
  if (!action) return;
  isSwiped = event.type === "pointerup";
  setTimeout(() => { isSwiped = false; }); // click 會緊接著 pointerup
  const isFlick = event.timeStamp - last < 80 && Math.abs(speed) > FLICK && Math.sign(speed) === Math.sign(dx);
  const isBack = Math.abs(speed) > FLICK && Math.sign(speed) !== Math.sign(dx); // 又滑回去，是不想換了
  isBusy = true;
  try {
    await action.end(dx, event.type === "pointerup" && !isBack && (Math.abs(dx) > FAR || isFlick));
  } finally {
    isBusy = false;
    root.classList.remove("swiping");
  }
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
  addEventListener("pointerdown", start);
  addEventListener("pointermove", move);
  addEventListener("pointerup", end);
  addEventListener("pointercancel", end);
  addEventListener("dragstart", (event) => { if (drag) event.preventDefault(); }); // 不要拖出連結或圖片
}
