# 日文輕小說翻譯閱讀器

把「小説家になろう」的章節複製、貼上，就會用 AI 翻成繁體中文，排成好讀的版面。
Windows、Mac、iPhone、Android 都能用，可以裝成 App，沒有網路時也能閱讀。

- 翻譯使用你自己的 AI 金鑰，預設是 Gemini。金鑰和小說都只存在你的裝置。
- 內文由你自己複製，程式不會自動抓取網站。譯文請只供自己閱讀。

## 安裝

| 裝置 | 做法 |
| --- | --- |
| iPhone | 用 Safari 打開網址，按分享，選「加入主畫面」 |
| Android | 用 Chrome 打開網址，選單裡選「安裝應用程式」 |
| Windows | 用 Edge 或 Chrome 打開網址，按網址列右邊的安裝圖示 |
| Mac | 用 Chrome 安裝，或用 Safari 選「檔案 > 加入 Dock」 |

## 備份

每台裝置有自己的書庫。在「備份與搬移」存成一個 zip，放到雲端硬碟，再到別的裝置還原。備份不含金鑰。

## 檔案結構

```
index.html        畫面
sw.js             離線使用
css/  fonts/  icons/
js/               畫面的操作
js/backend/       書庫、翻譯、備份
js/lang/          介面語言（日、韓、英）
```

沒有伺服器，也不需要安裝套件。字型採用 SIL OFL 授權，見 `fonts/OFL.txt`。
