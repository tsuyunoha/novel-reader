// 內文裡的圖片。書庫裡一張圖片是單獨一行「![寬x高](圖片/內容的 SHA-1.jpg)」，圖片檔本身另外存放
export const PICTURES = "圖片";
export const PICTURE_NAME = /^[\da-f]{40}\.(?:jpg|png|gif|webp|bmp)$/;
const LINE = new RegExp(`^!\\[(\\d+)x(\\d+)\\]\\(${PICTURES}/([\\da-f]{40}\\.\\w+)\\)$`);
const LINES = new RegExp(LINE.source, "gm");

export const formatPicture = ({ name, width, height }) => `![${width}x${height}](${PICTURES}/${name})`;

export function readPicture(line) {
  const [, width, height, name] = line.trim().match(LINE) ?? [];
  return name ? { name, width: Number(width), height: Number(height) } : null;
}

// 內容用到的圖片檔名
export const listPictures = (text) => [...new Set([...text.matchAll(LINES)].map((match) => match[3]))];

export const removePictures = (text) => text.replace(LINES, "");
