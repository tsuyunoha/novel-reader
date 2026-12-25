// 把一部小說做成 epub 電子書。手機內建的「書籍」、Google Play 圖書和電子書閱讀器都能打開
import { languageOf } from "../detect.js";
import { readPicture } from "../pictures.js";
import { t } from "../i18n.js";
import { strToU8, zipSync } from "../vendor/fflate.js";

const MIME = "application/epub+zip";
const IMAGES = { jpg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", bmp: "image/bmp" };
const STYLE = `body { line-height: 1.8; }
h2 { margin: 1em 0 2em; font-size: 1.3em; }
h3 { margin: 2em 0 1em; font-size: 1em; }
p { margin: 0 0 .8em; }
figure { margin: 1em 0; text-align: center; }
img { max-width: 100%; max-height: 100%; }
`;

// 控制字元不能放在 XML 裡
const escape = (text) => text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const page = (title, lang, body) => `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${lang}" xml:lang="${lang}">
<head><title>${escape(title)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head>
<body>
${body}
</body>
</html>
`;

function formatLine(line, pictures) {
  const picture = readPicture(line);
  if (picture) return pictures.has(picture.name) ? `<figure><img src="images/${picture.name}" alt="${escape(t("插圖"))}"/></figure>` : "";
  if (line.startsWith("## ")) return `<h3>${line === "## 本文" ? "＊" : escape(t(line.slice(3)))}</h3>`;
  return `<p>${escape(line.trim()) || "&#160;"}</p>`;
}

// 相同卷名、排在一起的章節放在一起。沒有卷名的直接放在最外層
function listParts(chapters) {
  const parts = [];
  for (const chapter of chapters) {
    if (!chapter.group || parts.at(-1)?.group !== chapter.group) parts.push({ group: chapter.group, chapters: [] });
    parts.at(-1).chapters.push(chapter);
  }
  return parts;
}

// chapters 是 [{title, group, lines}]，pictures 是 [[檔名, 內容]]。封面用第一張圖片
export function createEpub({ id, title, author, chapters: source, pictures }) {
  const names = new Set(pictures.map(([name]) => name));
  const chapters = source.map((chapter, i) => ({ ...chapter, file: `${String(i + 1).padStart(4, "0")}.xhtml` }));
  const parts = listParts(chapters);
  const lang = languageOf(chapters.slice(0, 5).flatMap(({ lines }) => lines.filter((line) => !readPicture(line))).join("").slice(0, 5000)) || "und";
  const cover = chapters.flatMap(({ lines }) => lines.map((line) => readPicture(line)?.name)).find((name) => names.has(name));

  const link = ({ file, title: name }) => `<li><a href="${file}">${escape(name)}</a></li>`;
  const nav = parts.map(({ group, chapters: inner }) => (group ? `<li><span>${escape(group)}</span><ol>${inner.map(link).join("")}</ol></li>` : inner.map(link).join(""))).join("\n");
  let order = 0;
  const point = (name, file, inner = "") => `<navPoint id="n${order += 1}" playOrder="${order}"><navLabel><text>${escape(name)}</text></navLabel><content src="${file}"/>${inner}</navPoint>`;
  // 舊的閱讀器看 toc.ncx
  const ncx = chapters.map(({ title: name, file }) => point(name, file)).join("\n");

  const items = [
    '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
    '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>',
    '<item id="style" href="style.css" media-type="text/css"/>',
    ...chapters.map(({ file }, i) => `<item id="c${i + 1}" href="${file}" media-type="application/xhtml+xml"/>`),
    ...pictures.map(([name], i) => `<item id="p${i + 1}" href="images/${name}" media-type="${IMAGES[name.split(".").at(-1)]}"${name === cover ? ' properties="cover-image"' : ""}/>`),
  ];
  const coverId = cover ? `\n<meta name="cover" content="p${pictures.findIndex(([name]) => name === cover) + 1}"/>` : "";
  const files = {
    "META-INF/container.xml": '<?xml version="1.0" encoding="utf-8"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>\n',
    "OEBPS/content.opf": `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id" xml:lang="${lang}">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="id">novel-reader:${escape(id)}</dc:identifier>
<dc:title>${escape(title)}</dc:title>
<dc:language>${lang}</dc:language>${author ? `\n<dc:creator>${escape(author)}</dc:creator>` : ""}
<meta property="dcterms:modified">${new Date().toISOString().slice(0, 19)}Z</meta>${coverId}
</metadata>
<manifest>
${items.join("\n")}
</manifest>
<spine toc="ncx">
${chapters.map((_, i) => `<itemref idref="c${i + 1}"/>`).join("\n")}
</spine>
</package>
`,
    "OEBPS/nav.xhtml": page(title, lang, `<nav epub:type="toc"><h1>${escape(title)}</h1><ol>\n${nav}\n</ol></nav>`),
    "OEBPS/toc.ncx": `<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head><meta name="dtb:uid" content="novel-reader:${escape(id)}"/></head>
<docTitle><text>${escape(title)}</text></docTitle><navMap>
${ncx}
</navMap></ncx>
`,
    "OEBPS/style.css": STYLE,
  };
  for (const { file, title: name, lines } of chapters) {
    files[`OEBPS/${file}`] = page(name, lang, `<h2>${escape(name)}</h2>\n${lines.map((line) => formatLine(line, names)).filter(Boolean).join("\n")}`);
  }
  // mimetype 要放在最前面，而且不能壓縮
  const packed = { mimetype: [strToU8(MIME), { level: 0 }] };
  for (const [name, text] of Object.entries(files)) packed[name] = strToU8(text);
  for (const [name, bytes] of pictures) packed[`OEBPS/images/${name}`] = [bytes, { level: 0 }];
  return new Blob([zipSync(packed, { level: 6 })], { type: MIME });
}
