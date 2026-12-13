/* ============================================================
 * config.js — 全域設定（API 金鑰、匯率、常數）
 * 這是唯一需要修改金鑰的檔案；亦可在 UI「設定」中即時覆寫。
 * ============================================================ */
window.App = window.App || {};

App.config = {
  baseCurrency: 'HKD',

  // ── AI（NVIDIA NIM，OpenAI 相容）─────────────────────────────
  // 一律經 Supabase Edge Function 代理呼叫，金鑰只留在雲端（見 supabase/functions/ai）。
  // 前端不再存放任何金鑰：apiKey 於此刻意留空；直連僅在本機（localhost）除錯時可用。
  ai: {
    provider: 'nvidia',
    apiKey: '',
    model: 'nvidia/nemotron-3.5-super-vl-120b-a12b',   // 同時支援文字與圖片（VL）
    endpoint: 'https://integrate.api.nvidia.com/v1/chat/completions',
    proxyFunction: 'ai',   // Supabase Edge Function 名稱
  },

  // ── Supabase（雲端同步；留空時自動改用本機 localStorage 示範模式）──
  // 只放「publishable / anon」公開金鑰；secret key 屬伺服器專用，切勿寫入前端。
  supabase: {
    url: 'https://fexrlymdicwoyzamapvt.supabase.co',
    anonKey: 'sb_publishable_lY0NKVQc2RwYIZ4V_k4zUg_Oq3A9BiD',
  },

  // ── 預設匯率（1 單位外幣 = ? HKD）─────────────────────────
  baseRates: { HKD: 1, JPY: 0.052, USD: 7.80, CNY: 1.08, TWD: 0.24, EUR: 8.45, GBP: 9.90, KRW: 0.0057 },

  // ── 即時匯率 API ───────────────────────────────────────────
  // 使用 open.er-api.com（免金鑰、支援 CORS）。失敗時沿用上方 baseRates。
  liveRateUrl: 'https://open.er-api.com/v6/latest/HKD',

  storageKey: 'hkfinance.v1',
};
