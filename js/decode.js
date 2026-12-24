// 只看內容決定文字編碼，不看檔名。讀不出文字（例如圖片）時回傳 null
const COMMON = new Set("的一是不了人我在有他這这中大來来上個个國国們们到說说時时要就出會会可也你對对生能而子那得於于著着下自之年過过發发後后作里裡，。「」…！？、：是什麼么為为沒没她家小心想知道看起樣样事情還还只現现樣很手已經经被把讓让無无種种はのをにがとたてでしなるいくすれっかもこそありさまよんだ이다는을를가의에은고하지도로 ");
const SAMPLE = 60_000;

const read = (encoding, bytes, fatal = false) => new TextDecoder(encoding, { fatal }).decode(bytes);

// 常用字的比例減去亂碼和控制字元的比例。用錯編碼時，幾乎都會變成罕用字
function score(text) {
  let common = 0;
  let broken = 0;
  let length = 0;
  for (const char of text) {
    if (/[\r\n\t\x20-\x7e]/.test(char)) continue;
    length += 1;
    if (COMMON.has(char)) common += 1;
    else if (/[\ufffd\ue000-\uf8ff\x00-\x1f\x80-\x9f]/.test(char)) broken += 1;
  }
  return length ? (common - broken * 5) / length : 0;
}

export function decodeText(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return read("utf-16le", bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return read("utf-16be", bytes);
  const sample = bytes.subarray(0, SAMPLE);
  const zeros = sample.reduce((sum, byte) => sum + (byte === 0), 0);
  try {
    if (!zeros) return read("utf-8", bytes, true);
  } catch { /* 不是完整的 UTF-8，換其他編碼 */ }
  const encodings = zeros ? ["utf-16le", "utf-16be"] : ["utf-8", "gb18030", "big5", "shift_jis", "euc-jp", "euc-kr", "utf-16le", "utf-16be"];
  const [best] = encodings.map((encoding) => ({ encoding, score: score(read(encoding, sample)) })).sort((a, b) => b.score - a.score);
  if (best.score < 0.05) return null;
  return read(best.encoding, bytes);
}
