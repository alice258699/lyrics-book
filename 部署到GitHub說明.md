# 🚀 如何把「歌詞本製作工具」部署到 GitHub Pages

本專案已經改為 **「本機＋雲端雙模式」**：
- **上傳到 GitHub Pages 後**：Windows、MacBook、iPad Air 只要打開你的專屬網址（`https://你的帳號.github.io/lyrics-book/`）就能直接用，不用開電腦伺服器！
- **API 金鑰安全**：你的 Gemini API Key 只會存在「你自己瀏覽器的 `localStorage`」裡，專案裡的 `.gitignore` 也已經保護好 `config.json`，不會外洩到 GitHub 上。

---

## 步驟一：在 GitHub 建立新的 Repository（儲存庫）

1. 登入 GitHub：https://github.com/
2. 點右上角 **`+`** → **`New repository`**。
3. Repository name 填一個英文名稱（例如 `lyrics-book`），選 **Public**（免費帳號只有 Public 才能開 GitHub Pages）或 Private（若有 Pro）。
4. 按 **`Create repository`**。

---

## 步驟二：把專案上傳到 GitHub

你可以用 **GitHub Desktop**（最簡單，不用打指令）或 **Git 指令**：

### 方法 A：使用 GitHub Desktop（推薦）
1. 下載安裝 GitHub Desktop：https://desktop.github.com/
2. 打開後選擇 **File → Add local repository...**，選取這個資料夾：
   `C:\Users\USER\iCloudDrive\01直播用\自製\歌詞本製作工具`
3. 確認左下方變更清單裡**沒有** `config.json`（因為 `.gitignore` 已經自動排除了）。
4. 填寫 Summary（例如 `Initial commit`）→ 點 **Commit to main** → 點上方 **Publish repository**。

### 方法 B：使用指令（若已安裝 Git）
在 `歌詞本製作工具` 資料夾打開終端機執行：
```bash
git init
git add .
git commit -m "Initial commit: Lyrics Book Studio"
git branch -M main
git remote add origin https://github.com/你的帳號/lyrics-book.git
git push -u origin main
```

---

## 步驟三：開啟 GitHub Pages（只要設定一次）

1. 回到 GitHub 網頁上的這個 Repository。
2. 點上方 **`Settings`** → 左側選單 **`Pages`**。
3. 在 **Build and deployment → Source** 下拉選單，將它從 `Deploy from a branch` 改成 **`GitHub Actions`**。
4. 回到上方 **`Actions`** 分頁，等約 1 分鐘看到綠色勾勾（`Deploy Lyrics Book Studio to GitHub Pages`）就部署完成！
5. 之後打開 `https://你的帳號.github.io/lyrics-book/` 即可使用！

---

## 在三台裝置上如何使用雲端版

- **第一次打開網址**：點右上角 **「⚙️ 設定」** 貼上你的 Gemini API Key（只會存在該台裝置的瀏覽器內）。
- **匯出 PDF 存到 iCloud「2歌回用」**：
  - **Windows / MacBook**：點「**📄 匯出 / 另存 PDF**」→ 目的地選「**另存為 PDF**」→ 直接存進 `iCloudDrive\00絡綺\2歌回用`。
  - **iPad Air (Safari)**：點「**📄 匯出 / 另存 PDF**」→ 在列印預覽畫面用兩指往外縮放（或點右上角分享鈕）→ 選「**儲存到檔案**」→ 選 `iCloud 雲碟 / 00絡綺 / 2歌回用`，就能直接用 GoodNotes 開啟做筆記！
