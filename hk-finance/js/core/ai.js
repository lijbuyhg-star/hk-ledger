/* ============================================================
 * ai.js — NVIDIA NIM（OpenAI 相容）API 串接
 * 1)「AI 一句話記帳」：自然語言 → 結構化 JSON（附雲端解釋）
 * 2) 收據相片視覺辨識（NVIDIA VL 模型）
 * 3) 未來收支趨勢預測
 *
 * 呼叫路徑：
 *   - 已設定 Supabase → 經 Edge Function（ai）代理，金鑰留在雲端、避開瀏覽器 CORS。
 *   - 未設定 Supabase → 直接呼叫 NVIDIA（瀏覽器會被 CORS 擋，僅供允許 CORS 的環境）。
 * 若全部失敗，會退回 nlp.js 本地規則引擎。
 * ============================================================ */
window.App = window.App || {};
App.ai = (function () {
  function cfg() { return App.config.ai; }
  function key() { return (getOverride() || cfg().apiKey || '').trim(); }
  function getOverride() { try { return localStorage.getItem('hkfinance.aiKey') || ''; } catch (e) { return ''; } }
  function setKey(k) { try { localStorage.setItem('hkfinance.aiKey', k || ''); } catch (e) {} }

  /** AI 是否可用：經代理（Supabase 已設定）或已備金鑰即視為可用 */
  function isReady() { return App.supabase.isConfigured() || !!key(); }

  // 關閉「思考模式」，避免回應被推理過程佔滿而拖慢、空回
  const THINK_OFF = { thinking: false };

  async function callViaProxy(messages, asJson) {
    const c = App.supabase.getClient();
    if (!c) throw new Error('Supabase 未設定，無法使用代理');
    const { data, error } = await c.functions.invoke(cfg().proxyFunction || 'ai', {
      body: { messages, json: !!asJson, max_tokens: 1500, temperature: 0.2 },
    });
    if (error) throw new Error(error.message || '代理呼叫失敗');
    if (!data || data.ok === false) throw new Error((data && data.error) || '代理回應異常');
    return data.text || '';
  }

  async function callDirect(messages, asJson) {
    const k = key();
    if (!k) throw new Error('未設定 NVIDIA API 金鑰');
    const res = await fetch(cfg().endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + k },
      body: JSON.stringify({
        model: cfg().model,
        messages,
        temperature: 0.2,
        max_tokens: 1500,
        chat_template_kwargs: THINK_OFF,
      }),
    });
    if (!res.ok) {
      const t = await res.text();
      throw new Error('NVIDIA API ' + res.status + ': ' + t.slice(0, 300));
    }
    const data = await res.json();
    const ch = data.choices && data.choices[0];
    return (ch && ch.message && ch.message.content) || '';
  }

  /** 依設定決定走代理或直連，取回純文字 */
  async function callApi(messages, asJson) {
    if (App.supabase.isConfigured()) return callViaProxy(messages, asJson);
    return callDirect(messages, asJson);
  }

  /** 從模型輸出擷取 JSON（容忍 ```json 包裹或多餘文字） */
  function extractJson(text) {
    if (!text) return null;
    try { return JSON.parse(text); } catch (e) {}
    const m = String(text).match(/\{[\s\S]*\}/);
    if (m) { try { return JSON.parse(m[0]); } catch (e) {} }
    return null;
  }

  function catList() {
    return App.data.categories.map(c => c.id + '(' + c.name + ')').join('、');
  }

  /** 今日日期（YYYY-MM-DD）：AI 未指定日期時一律以此為準 */
  function today() { return App.fmt.date(new Date()); }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  /** 把各種日期寫法（2024/11/3、2024.11.3…）統一為 YYYY-MM-DD；無法解析回空字串 */
  function normDate(s) {
    if (!s) return '';
    const m = String(s).match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
    if (!m) return '';
    const y = +m[1];
    if (y < 2000 || y > new Date().getFullYear() + 1) return '';
    return m[1] + '-' + pad2(+m[2]) + '-' + pad2(+m[3]);
  }

  /** 把 AI 回傳的物件正規化為 staging 項目 */
  function normalize(obj, opts, source) {
    const currency = (obj.currency || 'HKD').toUpperCase();
    const accounts = (opts && opts.accounts) || [];
    let accountId = obj.accountId;
    if (accountId && !accounts.some(a => a.id === accountId)) accountId = null;
    if (!accountId && accounts[0]) accountId = accounts[0].id;
    return Object.assign({}, obj, {
      source,
      rawText: (opts && opts.text) || '',
      date: normDate(obj.date) || today(),   // 日期亂來 → 一律校正；缺失時用當日
      confidence: obj.confidence || 'high',
      accountId,
      currency,
      amountHKD: App.currency.toHKD(obj.amount || 0, currency),
      splits: obj.splits || null,
      splitType: obj.splits ? (obj.splits.length === 2 ? 'half' : 'equal') : 'none',
    });
  }

  /**
   * 將句子解析為結構化帳務（一律使用 AI）。
   * 回傳物件含 explain（雲端解釋）；失敗時退回本地 nlp 引擎並標記。
   */
  async function parseTransaction(text, opts) {
    opts = opts || {};
    const accounts = opts.accounts || [];
    const acctList = accounts.map(a => a.id + '(' + a.name + '/' + a.currency + '/餘額' + a.balance + ')').join('、');
    const sys =
      '你是一個香港記帳助手。請把使用者的句子解析成 JSON，只輸出 JSON，不要多餘文字。\n' +
      '今天是 ' + today() + '。date 欄位規則：只有當使用者明確講出日期（如「昨晚」「11月20號」「上星期五」）才換算成該日；若使用者沒提到任何日期，date 必須直接填今日（' + today() + '），切勿自行亂填其他日期。\n' +
      '可選分類 id：' + catList() + '\n' +
      '可選帳戶：' + (acctList || '（尚無帳戶，accountId 填空字串）') + '\n' +
      '欄位：{"date":"YYYY-MM-DD","merchant":"商戶","categoryId":"分類id","amount":數字,"currency":"HKD|JPY|USD|CNY","accountId":"帳戶id或空字串","note":"備註","confidence":"high|low","splits":[{"name":"姓名","share":數字}],"explain":"用一句繁體中文解釋你如何判讀這筆帳（含幣別與拆帳）"}。\n' +
      'splits 僅在使用者提到平分/夾份/代墊時填寫，否則為 null。\n' +
      '借貸特別規則：若「別人還錢給我、收回借出的錢」（如「阿明還我 500」「收回借款」），categoryId 用 loan_in（收入）；若「我借錢給別人、我先墊付」（如「借 500 俾阿明」「幫阿明代墊」），categoryId 用 loan_out（支出）。此時 merchant 填「對方姓名」，note 說明是收回或借出。\n' +
      '若無法判斷某欄位，請填入合理預設並把 confidence 設為 low。';

    try {
      const out = await callApi([
        { role: 'system', content: sys },
        { role: 'user', content: '使用者句子：' + text },
      ], true);
      const obj = extractJson(out);
      if (!obj) throw new Error('回應非 JSON');
      return normalize(obj, opts, 'AI 一句話 (NVIDIA)');
    } catch (e) {
      console.warn('[ai] 解析失敗，改用本地引擎：', e.message);
      const r = App.nlp.parse(text, opts);
      r.source = '本地規則引擎';
      r.explain = '⚠️ AI 無法使用（' + e.message + '），已用本地規則解析，請仔細核對。';
      return r;
    }
  }

  /**
   * 用 NVIDIA VL 模型辨識收據 / 發票相片 → 單筆結構化帳務。
   * 若視覺辨識失敗（介面／連線問題），改用 OCR 抽出圖片文字，再把文字交給 AI 判讀。
   * @param {string} base64 不含 data: 前綴的 base64
   * @param {string} mimeType 例：image/jpeg
   */
  async function parseReceiptImage(base64, mimeType, opts) {
    opts = opts || {};
    const accounts = opts.accounts || [];
    const acctList = accounts.map(a => a.id + '(' + a.name + '/' + a.currency + ')').join('、');
    const text =
      '你是一個香港單據（收據／發票）辨識助手。請閱讀圖片中的收據，抽取「單一筆」最主要的消費，解析成 JSON 並只輸出 JSON。\n' +
      '今天是 ' + today() + '。若單據上清楚印有日期，採用該日期；若看不清或沒有日期，date 必須填今日（' + today() + '），切勿亂填其他日期。\n' +
      '可選分類 id：' + catList() + '\n' +
      '可選帳戶：' + (acctList || '（尚無帳戶，accountId 填空字串）') + '\n' +
      '欄位：{"date":"YYYY-MM-DD","merchant":"商戶名稱","categoryId":"分類id","amount":數字,"currency":"HKD|JPY|USD|CNY","accountId":"帳戶id或空字串","note":"備註","confidence":"high|low","explain":"一句話說明你從圖片看到什麼（商戶、金額、日期）"}。\n' +
      '金額或日期看不清時，把 confidence 設為 low。';
    try {
      const out = await callApi([{
        role: 'user',
        content: [
          { type: 'text', text },
          { type: 'image_url', image_url: { url: 'data:' + mimeType + ';base64,' + base64 } },
        ],
      }], true);
      const obj = extractJson(out);
      if (!obj) throw new Error('回應非 JSON');
      return normalize(obj, opts, '相片辨識 (NVIDIA VL)');
    } catch (e) {
      // 影像辨識失敗 → 先用 OCR 抽出圖片上的文字，再交給 AI 判斷帳單金額
      let ocrText = '';
      try { ocrText = await ocrImage(base64, mimeType); } catch (e2) { ocrText = ''; }
      if (!ocrText || !ocrText.trim()) throw e;
      const parsed = await parseTransaction(
        '以下是一張收據用 OCR 抽出的文字，請判斷這是什麼帳單、商戶、金額（多少錢）、幣別與日期：\n' + ocrText,
        Object.assign({}, opts, { text: ocrText }));
      parsed.source = '相片 OCR + AI';
      parsed.rawText = ocrText;
      parsed.explain = (parsed.explain ? parsed.explain + '　' : '') + '（視覺辨識失敗，已改用 OCR 抽出圖片文字後判讀）';
      return parsed;
    }
  }

  // ── OCR 後備：動態載入 tesseract.js，抽出圖片文字 ────────────
  let _tessPromise = null;
  function loadTesseract() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    if (_tessPromise) return _tessPromise;
    _tessPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.0/dist/tesseract.min.js';
      s.onload = () => (window.Tesseract ? resolve(window.Tesseract) : reject(new Error('OCR 引擎載入失敗')));
      s.onerror = () => { _tessPromise = null; reject(new Error('OCR 引擎載入失敗（可能離線）')); };
      document.head.appendChild(s);
    });
    return _tessPromise;
  }
  async function ocrImage(base64, mimeType) {
    const T = await loadTesseract();
    const dataUrl = 'data:' + mimeType + ';base64,' + base64;
    const res = await T.recognize(dataUrl, 'eng+chi_tra');
    return (res && res.data && res.data.text) || '';
  }

  /** 連線測試：回傳 { ok, message } */
  async function test() {
    try {
      const out = await callApi([{ role: 'user', content: '只回覆兩個字：OK' }], false);
      return { ok: true, message: out.slice(0, 200) };
    } catch (e) {
      return { ok: false, message: e.message };
    }
  }

  /** 未來收支趨勢預測：依歷史月度收支回傳 { forecast:[{month,income,expense}], summary } */
  async function forecast(historyText) {
    const sys =
      '你是一個香港個人理財趨勢預測模型。以下是使用者過去各月份的收支（單位 HKD）：\n' +
      historyText + '\n\n' +
      '請綜合趨勢（例如固定薪資、季節性支出、近期升跌）預測接下來 3 個月的收入與支出。\n' +
      '只輸出 JSON，不要多餘文字，格式：\n' +
      '{"forecast":[{"month":"YYYY-MM","income":數字,"expense":數字}],"summary":"一句話中文總結與節流建議"}';
    const out = await callApi([{ role: 'user', content: sys }], true);
    const obj = extractJson(out);
    if (!obj) throw new Error('回應非 JSON');
    return obj;
  }

  return { parseTransaction, parseReceiptImage, forecast, test, isReady, setKey, getOverride, key };
})();
