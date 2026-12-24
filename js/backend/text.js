// 處理文字的小工具
export const splitLines = (text) => {
  const lines = text.split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/);
  if (lines.at(-1) === "") lines.pop();
  return lines;
};

export const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const two = (number) => String(number).padStart(2, "0");

export function timeText(date = new Date()) {
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`;
}

// 用在檔名的時間，例如 20261223-203000
export const timeName = (text = timeText()) => text.replace(/[-:]/g, "").replace(" ", "-");
