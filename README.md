---
title: Taiwan Tender Explorer
emoji: 🏛️
colorFrom: blue
colorTo: indigo
sdk: gradio
app_file: app.py
pinned: false
---

# 台灣政府標案查詢與廠商競爭情報 (`taiwan-tender`)

已升級為 **GitHub Pages 純前端靜態網站**（Vite + React 19 + Tailwind CSS v4），即時讀取 [`tbdavid2019/pcc-actions-probe`](https://github.com/tbdavid2019/pcc-actions-probe) 每日自動累積的標案資料庫與分片競爭情報索引。

- **線上網址**：https://tbdavid2019.github.io/taiwan-tender/
- **關聯專案**：[台灣公司關係圖 (`taiwan-company-network`)](https://taiwan-company-network.david888.com/)

## 主要功能

1. **每日標案查詢**：
   - 直接在瀏覽器解壓 `.jsonl.gz` 每日標案清單，無需後端伺服器。
   - 支援採購性質（工程／財物／勞務）、公告類型、決標方式、機關名稱、機關代碼、標案案號、標案名稱、投標／得標廠商關鍵字篩選與 UTF-8 BOM CSV 匯出。
   - 點擊任意得標或未得標廠商膠囊，立即切換至該廠商的勝率與競爭情報。
2. **廠商勝率與競爭情報（競爭情報）**：
   - 按 8 碼統一編號前兩碼分片（`data/intel/by_id/<00..99|other>.json`），支援全期與近 1 / 3 / 5 年勝率切換。
   - 統計 **得標率**、**單一投標率**、**累計得標金額**、**得標平均底價落點**、**主要客戶機關**、**同場競標對手榜（逐案交手明細與各機關勝負分布）**，以及 **近期未得標明細（輸給誰、未得標原因、評選分數）**。

## 本地開發與測試

```bash
npm install
npm test
npm run dev
npm run build
```

## 舊版 Python Gradio App

原 Hugging Face Spaces 時期的 Python Gradio 介面保留於 [`app.py`](./app.py) 與 [`requirements.txt`](./requirements.txt) 供參考。

## 資料著作權聲明

本專案程式碼採開放原始碼釋出，標案資料內容版權歸屬行政院公共工程委員會「政府電子採購網」及各招標機關，部分欄位格式與解析規範參考 g0v / openfunltd `pcc.g0v.ronny.tw` 開放專案。
