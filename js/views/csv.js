/* ============================================================
 * views/csv.js — CSV 匯入（通用自動偵測欄位 → 一律送入「待驗證區」）
 * 不綁定特定銀行：自動偵測分隔符與常用欄位（日期／金額／幣別／商戶／備註），
 * 並提供手動欄位對應。匯入的每筆資料都會先進入待驗證區，人工核對後才入帳。
 * ============================================================ */
window.App = window.App || {}; App.views = App.views || {};

App.views.csv = {
  _parsed: null,     // { raw:[[...]], hasHeader:bool, headerIndex:int }
  _mapping: null,    // { dateCol, amountCol, currencyCol, merchantCol, noteCol, accountId, currency, sign }
  _result: null,     // 匯入後的成功摘要 { count, skipped }

  /** 掛載到指定容器（重繪時可安全再呼叫；狀態保存於本物件）*/
  mount(container) {
    if (!container) return;
    const c = container;
    if (this._result) { c.innerHTML = this._resultHtml(); this._bindResult(c); return; }
    c.innerHTML = this._formHtml();
    this._bind(c);
    if (this._parsed) this._renderStage(c);
  },

  _formHtml() {
    const accounts = App.store.accountsOf(App.store.get().activeLedgerId);
    return `<div class="field">
        <label>選擇 CSV 檔案</label>
        <label class="btn" style="cursor:pointer;display:inline-block">📄 選擇 CSV 檔案
          <input type="file" id="csvFile" accept=".csv,text/csv,text/plain" class="hidden" /></label>
      </div>
      ${accounts.length ? '' : '<div class="notice mb">⚠️ 目前尚無帳戶，請先到「🏦 帳戶與預算」新增帳戶，才能匯入。</div>'}
      <div id="csvStage"></div>`;
  },

  _bind(c) {
    const file = c.querySelector('#csvFile');
    if (!file) return;
    file.addEventListener('change', () => {
      const f = file.files && file.files[0]; if (!f) return;
      const rd = new FileReader();
      rd.onload = () => {
        const rows = parseCsv(String(rd.result || ''));
        if (!rows.length) { toast('❌ 檔案沒有可讀取的資料列'); return; }
        const det = detectMapping(rows);
        this._parsed = { raw: rows, hasHeader: det.headerIndex >= 0, headerIndex: det.headerIndex >= 0 ? det.headerIndex : 0 };
        this._mapping = {
          dateCol: det.cols.date, amountCol: det.cols.amount, currencyCol: det.cols.currency,
          merchantCol: det.cols.merchant, noteCol: det.cols.note,
          accountId: '', currency: 'HKD', sign: 'neg_expense',
        };
        this._renderStage(c);
      };
      rd.onerror = () => toast('❌ 讀取檔案失敗');
      rd.readAsText(f, 'UTF-8');
    });
  },

  /* ── 欄位對應 + 預覽 ───────────────────────────────────── */
  _renderStage(c) {
    const stage = c.querySelector('#csvStage'); if (!stage) return;
    const p = this._parsed, m = this._mapping;
    const accounts = App.store.accountsOf(App.store.get().activeLedgerId);
    if (!accounts.length) { stage.innerHTML = '<div class="notice">請先新增帳戶。</div>'; return; }

    const colOpts = this._colOptions(true);
    const acctOpts = '<option value="">請選擇扣款帳戶</option>' + accounts.map(a =>
      `<option value="${a.id}" ${a.id === m.accountId ? 'selected' : ''}>${esc(a.name)} (${a.currency})</option>`).join('');
    const curList = (App.currency && App.currency.list) ? App.currency.list() : ['HKD', 'CNY', 'USD', 'JPY'];
    const curOpts = curList.map(x => `<option value="${x}" ${x === m.currency ? 'selected' : ''}>${x}</option>`).join('');

    stage.innerHTML = `
      <div class="notice">已讀取 <b>${this._dataRows().length}</b> 列資料${p.hasHeader ? '（已略過標題列）' : ''}。請確認欄位對應後再匯入。</div>
      <div class="row">
        <div class="field"><label>日期欄</label><select id="csvDate">${colOpts}</select></div>
        <div class="field"><label>金額欄</label><select id="csvAmount">${colOpts}</select></div>
      </div>
      <div class="row">
        <div class="field"><label>幣別欄（可選）</label><select id="csvCurCol">${colOpts}</select></div>
        <div class="field"><label>商戶 / 說明欄（可選）</label><select id="csvMerchant">${colOpts}</select></div>
      </div>
      <div class="row">
        <div class="field"><label>備註欄（可選）</label><select id="csvNote">${colOpts}</select></div>
        <div class="field"><label>金額正負號解讀</label><select id="csvSign">
          <option value="neg_expense">負數＝支出、正數＝收入</option>
          <option value="pos_expense">正數＝支出、負數＝收入</option>
          <option value="all_expense">全部當作支出</option>
          <option value="all_income">全部當作收入</option>
        </select></div>
      </div>
      <div class="row">
        <div class="field"><label>扣款帳戶</label><select id="csvAcct">${acctOpts}</select></div>
        <div class="field"><label>預設幣別（幣別欄為空時使用）</label><select id="csvDefCur">${curOpts}</select></div>
      </div>
      <div class="flex wrap mt mb">
        <button type="button" class="btn sm ghost" id="csvHeader">標題列：${p.hasHeader ? '是' : '否'}</button>
        <span class="muted tiny">若第一列是欄位名稱，請保持「是」；點按可切換。</span>
      </div>
      <div id="csvPreview" class="mt"></div>
      <button class="btn primary" id="csvImport">⬆ 匯入到待驗證區</button>`;

    stage.querySelector('#csvDate').value = m.dateCol;
    stage.querySelector('#csvAmount').value = m.amountCol;
    stage.querySelector('#csvCurCol').value = m.currencyCol;
    stage.querySelector('#csvMerchant').value = m.merchantCol;
    stage.querySelector('#csvNote').value = m.noteCol;
    stage.querySelector('#csvSign').value = m.sign;

    this._bindStage(stage, c);
    this._updatePreview(stage);
  },

  _bindStage(stage, c) {
    const on = (sel, key) => { const el = stage.querySelector(sel); if (el) el.addEventListener('change', () => { this._mapping[key] = el.value; this._updatePreview(stage); }); };
    on('#csvDate', 'dateCol'); on('#csvAmount', 'amountCol'); on('#csvCurCol', 'currencyCol');
    on('#csvMerchant', 'merchantCol'); on('#csvNote', 'noteCol'); on('#csvSign', 'sign');
    const acct = stage.querySelector('#csvAcct');
    if (acct) acct.addEventListener('change', () => { this._mapping.accountId = acct.value; });
    const cur = stage.querySelector('#csvDefCur');
    if (cur) cur.addEventListener('change', () => { this._mapping.currency = cur.value; this._updatePreview(stage); });
    const hdr = stage.querySelector('#csvHeader');
    if (hdr) hdr.addEventListener('click', () => { this._parsed.hasHeader = !this._parsed.hasHeader; this._renderStage(c); });
    const imp = stage.querySelector('#csvImport');
    if (imp) imp.addEventListener('click', () => this._doImport());
  },

  _updatePreview(stage) {
    const box = stage.querySelector('#csvPreview'); if (!box) return;
    const rows = this._dataRows().slice(0, 5);
    if (!rows.length) { box.innerHTML = ''; return; }
    box.innerHTML = `<div class="muted tiny mb">預覽（前 ${rows.length} 列）：</div>` +
      rows.map(r => {
        const it = this._mapRow(r);
        const amt = it.valid ? App.fmt.money(it.amount, it.currency) : '（無法解析金額）';
        const cls = !it.valid ? 'muted' : (it.dir === 'income' ? 'pos' : 'neg');
        const sign = it.dir === 'income' ? '+' : '-';
        return `<div class="acct"><div class="name">${esc(it.date)} · ${esc(it.merchant)}</div>
          <b class="${cls}">${it.valid ? sign + amt : amt}</b></div>`;
      }).join('');
  },

  _doImport() {
    const S = App.store, m = this._mapping;
    if (!m.accountId) return toast('請先選擇「扣款帳戶」');
    const items = []; let skipped = 0;
    this._dataRows().forEach(r => {
      const it = this._mapRow(r);
      if (!it.valid) { skipped++; return; }
      items.push({
        accountId: m.accountId, merchant: it.merchant, categoryId: it.categoryId,
        amount: it.amount, currency: it.currency, date: it.date, note: it.note,
        source: 'CSV 匯入', confidence: 'high', rawText: r.join(','),
      });
    });
    if (!items.length) return toast('沒有可匯入的有效資料列（請確認「金額欄」對應是否正確）');
    this._result = { count: items.length, skipped };
    this._parsed = null; this._mapping = null;
    items.forEach(x => S.addStaging(x));
    App.router.updateNav();
    toast('✅ 已匯入 ' + items.length + ' 筆到待驗證區');
  },

  _resultHtml() {
    const r = this._result || { count: 0, skipped: 0 };
    return `<div class="card" style="background:var(--bg-2)">
      <div class="flex between" style="gap:8px;align-items:center">
        <b>✅ 已匯入 ${r.count} 筆，已送入待驗證區</b>
        <button class="btn sm primary" id="csvGoStaging">前往核對 →</button>
      </div>
      <div class="muted tiny mt">請到「待驗證區」逐筆核對並自由修改<strong>扣款帳戶、日期、商戶、分類、金額與幣別</strong>，確認無誤後再入帳${r.skipped ? `（另有 ${r.skipped} 筆無法解析金額，已略過）` : ''}。</div>
      <button class="btn ghost mt" id="csvAgain">再匯入另一個檔案</button>
    </div>`;
  },

  _bindResult(c) {
    const g = c.querySelector('#csvGoStaging');
    if (g) g.addEventListener('click', () => App.router.go('staging'));
    const a = c.querySelector('#csvAgain');
    if (a) a.addEventListener('click', () => { this._result = null; this.mount(c); });
  },

  /* ── 內部工具 ─────────────────────────────────────────── */
  _dataRows() {
    const p = this._parsed; if (!p) return [];
    if (!p.hasHeader) return p.raw;
    return p.raw.slice((p.headerIndex || 0) + 1);
  },
  _colCount() {
    const p = this._parsed; if (!p) return 0;
    let n = 0;
    p.raw.slice(0, 20).forEach(r => { if (r.length > n) n = r.length; });
    return n;
  },
  _colLabel(i) {
    const p = this._parsed;
    if (p && p.hasHeader && p.raw[p.headerIndex] && p.raw[p.headerIndex][i]) return String(p.raw[p.headerIndex][i]).trim();
    return '';
  },
  _colOptions(none) {
    const n = this._colCount();
    let out = none ? '<option value="">（不使用）</option>' : '';
    for (let i = 0; i < n; i++) {
      const label = this._colLabel(i);
      out += `<option value="${i}">第 ${i + 1} 欄${label ? '：' + esc(label) : ''}</option>`;
    }
    return out;
  },
  _mapRow(r) {
    const m = this._mapping || {};
    const rawAmt = m.amountCol === '' || m.amountCol == null ? NaN : parseAmount(r[m.amountCol]);
    const amount = isFinite(rawAmt) ? Math.abs(rawAmt) : 0;
    const dir = isFinite(rawAmt) ? dirOf(rawAmt, m.sign) : 'expense';
    let currency = m.currency || 'HKD';
    if (m.currencyCol !== '' && m.currencyCol != null) { const cur = normCur(r[m.currencyCol]); if (cur) currency = cur; }
    const merchant = (m.merchantCol !== '' && m.merchantCol != null && String(r[m.merchantCol] || '').trim()) || 'CSV 匯入';
    const note = (m.noteCol !== '' && m.noteCol != null) ? String(r[m.noteCol] || '').trim() : '';
    const date = (m.dateCol === '' || m.dateCol == null) ? '' : parseDate(r[m.dateCol]);
    return {
      date: date || App.fmt.date(new Date()), merchant, amount, currency, note, dir,
      categoryId: dir === 'income' ? 'other_income' : 'other_expense',
      valid: isFinite(rawAmt) && rawAmt !== 0,
    };
  },
};

/* ── CSV 解析（支援引號、逗號 / 分號 / Tab 分隔、BOM、CRLF）── */
function detectDelimiter(text) {
  const first = String(text).split(/\r?\n/)[0] || '';
  let best = ',', bestN = -1;
  [',', ';', '\t'].forEach(d => { const n = first.split(d).length; if (n > bestN) { bestN = n; best = d; } });
  return best;
}
function parseCsv(text) {
  text = String(text).replace(/^\uFEFF/, '');
  const delim = detectDelimiter(text);
  const rows = [];
  let row = [], field = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false; }
      else field += ch;
    } else if (ch === '"') { inQ = true; }
    else if (ch === delim) { row.push(field); field = ''; }
    else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (ch === '\r') { /* 略過 */ }
    else field += ch;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows.filter(r => r.some(c => String(c).trim() !== ''));
}

/* ── 通用欄位自動偵測 ─────────────────────────────────────── */
const KEY = {
  date: ['日期', 'date', '交易日', '時間'],
  amount: ['金額', 'amount', '支出', '收入', '存入', '提出', '發生額', '交易額', '數額', 'money'],
  currency: ['幣別', '貨幣', 'currency', '幣種'],
  merchant: ['商戶', '商戶名稱', '交易描述', '描述', '說明', '摘要', '項目', 'merchant', 'description'],
  note: ['備註', 'note', 'memo', '附註', '附言', '參考', 'remark'],
};
function hit(h, arr) { return arr.some(w => h.indexOf(w) >= 0); }

function detectMapping(rows) {
  const cols = { date: '', amount: '', currency: '', merchant: '', note: '' };
  const limit = Math.min(rows.length, 6);
  for (let i = 0; i < limit; i++) {
    const cells = rows[i].map(x => String(x == null ? '' : x).trim().toLowerCase());
    const found = {}; let hits = 0;
    cells.forEach((h, ci) => {
      if (!h) return;
      const order = ['date', 'amount', 'currency', 'merchant', 'note'];
      for (let k = 0; k < order.length; k++) {
        const key = order[k];
        if (found[key] === undefined && hit(h, KEY[key])) { found[key] = ci; hits++; break; }
      }
    });
    if (hits >= 2 && found.amount !== undefined) {
      Object.keys(cols).forEach(k => { if (found[k] !== undefined) cols[k] = found[k]; });
      return { headerIndex: i, cols };
    }
  }
  // 無標題：以第一列資料推斷日期欄與金額欄
  const sample = rows[0] || [];
  sample.forEach((v, ci) => {
    const s = String(v == null ? '' : v).trim();
    if (cols.date === '' && looksDate(s)) cols.date = ci;
    else if (cols.amount === '' && looksNumber(s)) cols.amount = ci;
  });
  return { headerIndex: -1, cols };
}

function looksDate(s) {
  return /^\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}/.test(s)
    || /^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}$/.test(s)
    || /^\d{8}$/.test(s);
}
function looksNumber(s) {
  const t = String(s).replace(/[^\d.\-+]/g, '');
  return /^-?\+?\d+(\.\d+)?$/.test(t) && t !== '';
}

/* ── 日期 / 金額 / 幣別解析 ──────────────────────────────── */
function parseDate(s) {
  s = String(s == null ? '' : s).trim();
  if (!s) return '';
  let m = s.match(/(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/);
  if (m) return ymd(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
  if (m) { let y = +m[3]; if (y < 100) y += 2000; return ymd(y, +m[2], +m[1]); }   // DD/MM/YYYY（港式）
  m = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) return ymd(+m[1], +m[2], +m[3]);
  return '';
}
function ymd(y, mo, d) {
  if (!(y >= 1900 && y <= 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31)) return '';
  return y + '-' + (mo < 10 ? '0' : '') + mo + '-' + (d < 10 ? '0' : '') + d;
}
function parseAmount(s) {
  s = String(s == null ? '' : s).trim();
  if (!s) return NaN;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  const n = parseFloat(s.replace(/[^\d.\-+]/g, ''));
  if (!isFinite(n)) return NaN;
  return neg ? -Math.abs(n) : n;
}
function dirOf(amount, sign) {
  if (sign === 'all_expense') return 'expense';
  if (sign === 'all_income') return 'income';
  if (sign === 'pos_expense') return amount >= 0 ? 'expense' : 'income';
  return amount <= 0 ? 'expense' : 'income';   // neg_expense（銀行月結單常見）
}
function normCur(s) {
  const raw = String(s == null ? '' : s).trim();
  if (!raw) return '';
  const up = raw.toUpperCase();
  const list = (App.currency && App.currency.list) ? App.currency.list() : [];
  if (list.indexOf(up) >= 0) return up;
  const alias = {
    'HK$': 'HKD', '$': 'HKD', '港幣': 'HKD', '港纸': 'HKD',
    'US$': 'USD', '美金': 'USD', '美元': 'USD',
    '¥': 'JPY', '円': 'JPY', '日圓': 'JPY', '日元': 'JPY',
    'CN¥': 'CNY', 'RMB': 'CNY', '人仔': 'CNY', '人民幣': 'CNY', '人民币': 'CNY',
    'NT$': 'TWD', '台幣': 'TWD', '€': 'EUR', '歐元': 'EUR', '歐羅': 'EUR',
    '£': 'GBP', '英鎊': 'GBP', '₩': 'KRW', '韓圜': 'KRW', '韓元': 'KRW',
  };
  return alias[up] || alias[raw] || '';
}

function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
