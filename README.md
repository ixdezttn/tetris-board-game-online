# 俄羅斯方塊桌遊 Online（2 人連線對戰版）

依據 MegaHouse《テトリスボードゲーム》（2026）實體桌遊規則製作的網頁版 2 人即時連線對戰遊戲，亦內建 **AI 對手模式** 與 **單人練習模式**。

## 遊戲特色與規則
- **8×16 透明立盤・不消行**：每回合雙方同步獲得相同的方塊卡（24 張洗牌抽 23 張），方塊由頂部垂直掉落，可 90° 旋轉但不可鏡像翻轉。
- **連續滿列平方計分**：橫列排滿後不消除，連續相鄰的滿列數 $n$ 可得 $n^2$ 分（1 列 1 分、2 連列 4 分、3 連列 9 分、4 連列 16 分…）。
- **★ 干擾方塊（オジャマミノ）**：覆蓋盤面上的 ★ 圖示時，攻擊方可從 4 種黑色干擾塊中任選形狀、旋轉角度與目標欄位，直接投入對手盤面！
- **HOLD 與白ミノ補洞**：支援 HOLD 暫存/交換，每位玩家並擁有 2 顆 1×1 白ミノ可補齊單格空洞。
- **爆頂直接判負**：任一方塊超出頂部紅線即立即結束，爆頂方直接落敗。

---

## 本機開發與啟動

需求：Node.js 18+

```bash
# 1. 安裝依賴
npm install

# 2. 啟動開發模式（前端 Vite :5173 + 後端 Socket.IO :3001）
npm run dev
```

開啟瀏覽器前往 `http://localhost:5173`（區網內其他裝置可透過您的區域 IP + `:5173` 連線）。

### 正式環境建置與本機預覽（單一 Port）

```bash
npm run build
npm start
```

建置完成後，後端會同時提供前端靜態頁面與 WebSocket 服務於 `http://localhost:3001`。

### 執行核心引擎測試

```bash
npm test
```

---

## 推送至 GitHub (`ixdezttn`) 並部署至 Render

本專案已內建 [`render.yaml`](./render.yaml) 單一 Web Service 設定檔，直接推送至 GitHub 即可一鍵部署：

```bash
git init
git add .
git commit -m "Initial commit: Tetris Board Game Online"
git branch -M main
git remote add origin https://github.com/ixdezttn/tetris-board-game-online.git
git push -u origin main
```

1. 登入 [Render Dashboard](https://dashboard.render.com/)
2. 點選 **New +** → **Blueprint**（或 **Web Service**），選擇 `ixdezttn/tetris-board-game-online` 儲存庫
3. Render 會自動讀取 `render.yaml`：
   - **Build Command**: `npm install && npm run build`
   - **Start Command**: `npm start`
4. 部署完成後即可將網址分享給朋友，透過 4 碼房號或一鍵複製的邀請連結進行 2 人即時對戰！
