// 估計的 Gemini 剩餘用量。Gemini 不提供剩餘次數，所以由工具記錄的次數推算
import { locale, t, translateMessage } from "./i18n.js";
import { $, element } from "./dom.js";

export function showUsage(usage) {
  $("usage").hidden = !usage;
  if (!usage) return;
  const { model, used, limit, reported, exhausted, next } = usage;
  const left = exhausted ? 0 : limit === null ? null : Math.max(limit - used, 0);
  const share = left === null ? 1 : limit ? left / limit : 0;
  const reset = new Date(usage.reset * 1000).toLocaleString(locale, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

  $("battery-level").style.width = `${share * 100}%`;
  $("usage").classList.toggle("low", share <= 0.25);
  $("usage-count").textContent = left === null ? t("剩餘不明") : exhausted ? t("用完了") : t("約剩 {0} 次", left);
  $("usage").ariaLabel = t("Gemini 免費用量");

  const rows = [
    [t("目前模型"), model],
    [t("今天剩餘"), exhausted ? t("用完了") : left === null ? t("不知道（已用 {0} 次）", used) : t("約 {0}／{1} 次", left, limit)],
    [exhausted ? t("現在改用") : t("用完改用"), translateMessage(next?.replace("輕量模型，", "")) || t("沒有，要等重新計算")],
    [t("重新計算"), reset],
  ];
  $("usage-tip").replaceChildren(
    element("dl", {}, ...rows.flatMap(([name, value]) => [element("dt", { textContent: name }), element("dd", { textContent: value })])),
    element("p", {}, exhausted ? "" : t("估計值{0}。", limit === null || reported ? "" : t("，上限因帳號而異")), element("a", {
      href: "https://aistudio.google.com/rate-limit", target: "_blank", rel: "noreferrer", textContent: t("查看實際用量"),
    })),
  );
}

// 滑鼠移上去時顯示說明，按一下固定住，再按一下收起
export function startUsage() {
  const button = $("usage");
  const tip = $("usage-tip");
  let pinned = false;
  const show = (open) => {
    tip.classList.toggle("shown", open);
    button.setAttribute("aria-expanded", open);
    if (!open) pinned = false;
  };
  const leave = (event) => {
    if (!pinned && !button.contains(event.relatedTarget) && !tip.contains(event.relatedTarget)) show(false);
  };
  button.onmouseenter = () => show(true);
  button.onmouseleave = tip.onmouseleave = leave;
  button.onclick = () => {
    pinned = !pinned;
    show(pinned);
  };
  addEventListener("click", (event) => {
    if (!event.target.closest("#usage, #usage-tip")) show(false);
  });
}
