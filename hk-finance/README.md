# HK Ledger · 香港多帳本記帳系統

一個純前端的香港生活記帳 Web App：多帳本、多幣種（HKD/JPY/USD）、
**待手動驗證區（Staging Queue）**、AI 一句話記帳、雙層預算、群組清算、
三大統計視角與對話式財務助手。全新安裝為**空白狀態**，由你親手建立所有資料。

---

## 一、快速開始（3 種模式）

### 模式 A：本機示範（最快，無需後端）
直接用瀏覽器開啟 `hk-finance/index.html` 即可。資料存於瀏覽器 localStorage，
全新安裝為空白狀態（1 個預設帳本「我的帳本」，尚無帳戶 / 交易 / 預算）。

> 建議用本機伺服器以避免少數瀏覽器的 `file://` 限制：
> ```powershell
> cd "C:\Users\doris\OneDrive\文件\Trae-CN\default\hk-finance"
> python -m http.server 5173     # 或  npx serve .
> # 開啟 http://localhost:5173
> ```

### 模式 B：接上 Supabase（雲端同步）
1. 到你的 Supabase 專案 → **SQL Editor**，貼上並執行 [`supabase/schema.sql`](supabase/schema.sql) 全文
   （建立資料表、RLS 權限、分類種子；**不含任何測試資料**）。
2. 專案 → **Settings → API**，複製 `Project URL` 與 `anon public` key。
3. 打開 App → 左下角隱蔽的 **⚙ 設定**（滑鼠移入才明顯）→ 填入 Supabase URL 與 anon key → 儲存。
4. 所有資料表皆為空白，登入後由你在 App 內自行建立帳本 / 帳戶 / 交易。

### 模式 C：NVIDIA AI 雲端解析 / 辨識 / 預測
見下方〈三、NVIDIA AI（NIM）建置與使用〉。

---

## 二、Supabase SQL 說明

`supabase/schema.sql` 內含：

| 資料表 | 用途 |
|---|---|
| `profiles` | 使用者檔案（註冊時由觸發器自動建立）|
| `ledgers` | 多帳本（個人日常 / 旅行 / 合租）|
| `accounts` | 帳戶（bank / credit / ewallet / cash / foreign，含歷史成本匯率）|
| `categories` | 收支分類（全域種子，含香港圖示）|
| `transactions` | 正式交易（原幣金額 + `amount_hkd`）|
| `staging_items` | **待手動驗證區**（AI/CSV/收據 暫存，含 `confidence`、`raw_text`、`splits`）|
| `budgets` | 雙層預算（`total` + `categories` JSON）|
| `savings_goals` | 存錢目標 |
| `groups` / `group_members` / `group_entries` | 群組與借貸清算（`shares` JSON）|

- **RLS**：所有表以「帳本擁有者 = `auth.uid()`」為界，僅本人可讀寫；`categories` 所有人可讀。
- **觸發器**：`on_auth_user_created` 於註冊時建立 `profiles`。
- **檢視**：`v_account_hkd` 提供帳戶歷史成本港幣折算。schema 不含任何測試資料。

---

## 三、NVIDIA AI（NIM）建置與使用

本 App 的 AI（一句話記帳、收據辨識、收支預測）改用 **NVIDIA NIM** 的 OpenAI 相容端點。
模型預設 `nvidia/nemotron-3.5-super-vl-120b-a12b`（同時支援文字與圖片），並以
`chat_template_kwargs:{thinking:false}` 關閉推理模式以加快回應。

> ⚠️ NVIDIA 的 API **不支援瀏覽器直連**（回應沒有 CORS 標頭），所以務必走下方「Edge Function 代理」。

### 方式 1：Supabase Edge Function 代理（建議，正式可用）
金鑰只留在雲端，前端不會外洩，也繞過瀏覽器 CORS 限制。
```powershell
supabase login
supabase link --project-ref <你的專案 ref>
supabase secrets set NVIDIA_API_KEY=nvapi-xxxxxxxx
supabase functions deploy ai --no-verify-jwt   # 檔案：supabase/functions/ai/index.ts
```
接著在 App 的 **⚙ 設定** 填入 Supabase URL 與 anon key（或寫在 `js/config.js`）。
前端呼叫：
```js
const { data } = await supabase.functions.invoke('ai', {
  body: { messages: [{ role: 'user', content: '昨晚同阿明食譚仔 185 蚊 八達通代墊，三人平分' }], json: true }
});
// data.text → 模型輸出的 JSON 字串
```

### 方式 2：前端直連（僅限允許 CORS 的環境，會被瀏覽器擋，不建議）
- 金鑰放在 [`js/config.js`](js/config.js) 的 `ai.apiKey`，或直接在 **⚙ 設定** 輸入（只存 localStorage）。
- 失敗會自動退回本地規則引擎（`js/core/nlp.js`）。
- 相關程式：[`js/core/ai.js`](js/core/ai.js)（`parseTransaction` / `parseReceiptImage` / `forecast` / `test`）。
- **⚙ 設定 → 🔌 測試連線** 可即時驗證。

---

## 四、功能對照表

| 需求 | 位置 | 檔案 |
|---|---|---|
| 頂部帳本切換 + 即時 KPI + 總淨資產 | 頂部固定欄 | [app.js](js/app.js) |
| 多幣種匯率 / 匯差損益 | 頂部 ↻ 匯率、帳戶卡片 | [currency.js](js/core/currency.js) |
| **待手動驗證區**（可編輯 + 確認入帳扣餘額）| 分頁「待驗證區」| [staging.js](js/views/staging.js) |
| AI 一句話記帳（NVIDIA 解析 + 雲端解釋，自動進待驗證區）| 記帳輸入 · A | [input.js](js/views/input.js) + [ai.js](js/core/ai.js) |
| 收據相片辨識（NVIDIA VL 視覺，自動進待驗證區）| 記帳輸入 · B | [input.js](js/views/input.js) |
| 傳統手動表單（日曆選日期、直接入帳）| 記帳輸入 · C | [input.js](js/views/input.js) |
| 帳戶管理 + 雙層預算 + 存錢目標 | 帳戶與預算 | [accounts.js](js/views/accounts.js) |
| 群組借貸 + 最佳清算路徑 | 群組清算 | [groups.js](js/views/groups.js) + [settlement.js](js/core/settlement.js) |
| 交易明細 + CSV 匯出 / 月曆 / 圖表預測 | 統計分析 | [reports.js](js/views/reports.js) |

---

## 五、專案結構

```
hk-finance/
├─ index.html                # 外殼：頂部欄 / 導航 / 彈窗
├─ css/styles.css
├─ js/
│  ├─ config.js              # API 金鑰、匯率、常數
│  ├─ data/
│  │  └─ categories.js       # 收支分類
│  ├─ core/
│  │  ├─ fmt.js              # 格式化
│  │  ├─ currency.js         # 多幣種匯率與折算
│  │  ├─ store.js            # 中央狀態 + localStorage
│  │  ├─ nlp.js              # 前端規則引擎（離線解析）
│  │  ├─ ai.js              # NVIDIA NIM API 串接
│  │  ├─ settlement.js       # 最佳清算路徑
│  │  └─ supabase.js         # Supabase 同步（可選）
│  ├─ views/                 # 每個功能一個檔，方便分階段擴充
│  │  ├─ dashboard.js  staging.js  input.js
│  │  ├─ accounts.js   groups.js   reports.js
│  └─ app.js                 # 啟動 / 路由 / 頂部欄 / UI
├─ supabase/
│  ├─ schema.sql             # ← 貼到 Supabase SQL Editor 執行
│  └─ functions/ai/index.ts  # NVIDIA AI 安全代理（Edge Function）
```

## 六、注意事項
- NVIDIA AI 建議經 Supabase Edge Function 代理（見 `supabase/functions/ai`）；前端直連會被瀏覽器 CORS 擋且暴露金鑰。
- 匯率採即時 API（open.er-api.com，免金鑰、支援 CORS）；抓取失敗時沿用 `config.js` 的 `baseRates` 預設表。
- 若 Chart.js CDN 無法載入（離線），「圖表分析」會顯示提示，其餘功能不受影響。
