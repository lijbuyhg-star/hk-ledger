/* ============================================================
 * store.js — 中央狀態管理（單一來源真相）
 * 本機 localStorage 持久化；Supabase 可選同步（見 core/supabase.js）
 * ============================================================ */
window.App = window.App || {};
App.store = (function () {
  const KEY = App.config.storageKey;
  const VERSION = 3;         // v3：主鍵改用 UUID，以對應 Supabase uuid 欄位
  let mem = null;            // localStorage 不可用時的記憶體後備
  let state = null;
  const listeners = [];

  // ── 唯一識別碼（UUID，對應 Supabase uuid 主鍵）──────────────
  function newId() {
    try { if (window.crypto && crypto.randomUUID) return crypto.randomUUID(); } catch (e) {}
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
      const r = Math.random() * 16 | 0, v = c === 'x' ? r : (r & 0x3 | 0x8);
      return v.toString(16);
    });
  }
  function isUuid(v) { return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || '')); }

  // ── 持久化 ────────────────────────────────────────────────
  function safeGet() {
    try { return localStorage.getItem(KEY); } catch (e) { return mem; }
  }
  function safeSet(v) {
    try { localStorage.setItem(KEY, v); } catch (e) { mem = v; }
  }

  function emptyState() {
    const ledId = newId();
    const led = { id: ledId, name: '我的帳本', icon: '📒', type: 'daily', baseCurrency: 'HKD' };
    return {
      ledgers: [led],
      accounts: [], transactions: [], staging: [], transfers: [],
      budgets: { [ledId]: { total: 0, categories: {} } },
      goals: [], groups: [], groupEntries: [],
      activeLedgerId: ledId,
      displayCurrency: 'HKD',
      _trash: [],
      _customCats: [],
      _removedCats: [],
      _people: [],
      _loanActions: {},   // { transactionId: 'lend'|'repay'|'borrow'|'collect' }（借貸動作，跨裝置同步）
      _deleted: {},       // { id: ISO時間 } 墓碑：記錄已刪除的列，避免其他裝置把它們「合併」回來
      _meta: { version: VERSION, createdAt: new Date().toISOString() },
    };
  }

  function load() {
    const raw = safeGet();
    if (raw) {
      try { state = JSON.parse(raw); } catch (e) { state = emptyState(); }
      // 版本不符或結構異常時重置為乾淨狀態
      if (!state || !state.ledgers || !state._meta || state._meta.version !== VERSION) state = emptyState();
      if (!Array.isArray(state._trash)) state._trash = [];   // 向後相容：舊資料沒有垃圾桶欄位
      if (!Array.isArray(state._customCats)) state._customCats = [];   // 向後相容：舊資料沒有自訂分類
      if (!Array.isArray(state._removedCats)) state._removedCats = []; // 向後相容：已刪除的預設分類
      if (!Array.isArray(state._people)) state._people = [];           // 向後相容：人物名單
      if (!Array.isArray(state.transfers)) state.transfers = [];       // 向後相容：帳戶轉帳
      if (!state._loanActions || typeof state._loanActions !== 'object') state._loanActions = {};  // 向後相容：借貸動作
      if (!state._deleted || typeof state._deleted !== 'object') state._deleted = {};              // 向後相容：刪除墓碑
    } else {
      state = emptyState();
    }
    App.data.rebuild(state._customCats, state._removedCats);
    persist();
  }

  /** 以雲端資料整體取代本機狀態（供 sync.js 使用） */
  function replaceState(next) {
    if (!next || !next.ledgers || !next.ledgers.length) return;
    const prev = state || emptyState();
    state = Object.assign(emptyState(), next);
    state._meta = { version: VERSION, createdAt: (state._meta && state._meta.createdAt) || new Date().toISOString() };
    if (!state.ledgers.some(l => l.id === state.activeLedgerId)) state.activeLedgerId = state.ledgers[0].id;
    // 本機專屬欄位（垃圾桶 / 人物名單 / 自訂分類）：若雲端未提供，沿用目前本機資料，
    // 避免每次同步 / 登入 / 重載都被空值覆蓋而遺失。
    if (!Array.isArray(state._trash)) state._trash = Array.isArray(prev._trash) ? prev._trash : [];
    if (!Array.isArray(state._customCats)) state._customCats = Array.isArray(prev._customCats) ? prev._customCats : [];
    if (!Array.isArray(state._removedCats)) state._removedCats = Array.isArray(prev._removedCats) ? prev._removedCats : [];
    if (!Array.isArray(state._people)) state._people = Array.isArray(prev._people) ? prev._people : [];
    if (!Array.isArray(state.transfers)) state.transfers = [];
    if (!state._loanActions || typeof state._loanActions !== 'object') state._loanActions = (prev._loanActions && typeof prev._loanActions === 'object') ? prev._loanActions : {};
    if (!state._deleted || typeof state._deleted !== 'object') state._deleted = (prev._deleted && typeof prev._deleted === 'object') ? prev._deleted : {};
    App.data.rebuild(state._customCats, state._removedCats);
    notify('sync');
  }

  function persist() { safeSet(JSON.stringify(state)); }

  // ── 借貸動作（loanAction）────────────────────────────────
  // 存在交易物件上（本機）並快取於 state._loanActions（跟隨 app_state 上雲），
  // 讓另一部裝置同步後仍能分辨「借出／還錢／借入／收回」。
  function setLoanAction(id, action) {
    if (!state._loanActions || typeof state._loanActions !== 'object') state._loanActions = {};
    if (action) state._loanActions[id] = action; else delete state._loanActions[id];
  }
  function clearLoanAction(id) { if (state._loanActions) delete state._loanActions[id]; }

  // ── 刪除墓碑（避免其他裝置把已刪除的列合併回來）──────────────
  const DELETED_MAX = 600;
  function markDeleted(ids) {
    if (!state._deleted || typeof state._deleted !== 'object') state._deleted = {};
    const at = new Date().toISOString();
    (ids || []).forEach(id => { if (id) state._deleted[id] = at; });
    const keys = Object.keys(state._deleted);
    if (keys.length > DELETED_MAX + 200) {   // 只保留最新的一批，避免無限成長
      keys.sort((a, b) => String(state._deleted[b]).localeCompare(String(state._deleted[a])));
      const keep = {};
      keys.slice(0, DELETED_MAX).forEach(k => { keep[k] = state._deleted[k]; });
      state._deleted = keep;
    }
  }
  function unmarkDeleted(id) { if (state._deleted) delete state._deleted[id]; }

  function get() { return state; }

  // ── 事件 ─────────────────────────────────────────────────
  function subscribe(fn) { listeners.push(fn); return () => { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); }; }
  function notify(reason) { persist(); listeners.forEach(fn => { try { fn(state, reason); } catch (e) { console.error(e); } }); }

  // ── 查詢 ─────────────────────────────────────────────────
  function ledger() { return state.ledgers.find(l => l.id === state.activeLedgerId); }
  function ledgerTransactions(ledgerId) {
    const id = ledgerId || state.activeLedgerId;
    return state.transactions.filter(t => t.ledgerId === id);
  }
  function accountById(id) { return state.accounts.find(a => a.id === id); }
  function accountsOf(ledgerId) {
    const id = ledgerId || state.activeLedgerId;
    return state.accounts.filter(a => a.ledgerId === id);
  }
  function stagingOf(ledgerId) {
    // staging 項目以「來源帳戶所屬帳本」歸類；無帳戶時用項目自帶的 ledgerId，
    // 不再回落至當前帳本，避免未綁定的項目同時出現在每個帳本。
    const id = ledgerId || state.activeLedgerId;
    return state.staging.filter(s => {
      const acct = accountById(s.accountId);
      return (acct ? acct.ledgerId : s.ledgerId) === id;
    });
  }

  /** 帳戶餘額折算為 HKD */
  function accountHKD(acct) { return App.currency.toHKD(acct.balance, acct.currency); }

  /** 全資產港幣總淨資產（所有帳本）*/
  function netAssetsHKD() {
    return state.accounts.reduce((sum, a) => sum + accountHKD(a), 0);
  }

  /** 指定帳本之港幣淨資產（該帳本所有帳戶餘額折 HKD）*/
  function ledgerNetAssetsHKD(ledgerId) {
    const id = ledgerId || state.activeLedgerId;
    return state.accounts.filter(a => a.ledgerId === id).reduce((sum, a) => sum + accountHKD(a), 0);
  }

  /** 指定帳本之當前月收支（HKD）*/
  function monthTotals(ledgerId, monthKey) {
    const id = ledgerId || state.activeLedgerId;
    const mk = monthKey || App.fmt.monthKey(new Date());
    let income = 0, expense = 0;
    const add = (t) => {
      if (App.fmt.monthKey(new Date(t.date)) !== mk) return;
      if (t.type === 'income') income += t.amountHKD;
      else expense += t.amountHKD;
    };
    state.transactions.forEach(t => { if (t.ledgerId === id) add(t); });
    groupFlows(id).forEach(add);   // 群組墊支／還款也計入「我」的收支
    return { income, expense, net: income - expense };
  }

  /** 「別人還錢給我」性質之收入分類：一次性收回，非固定收入 */
  const REPAY_INCOME_CATS = ['loan_in', 'grp_repay_in'];

  /** 指定帳本、指定月之「別人還錢給我」收入（HKD）— 供 AI 趨勢預測排除一次性還款 */
  function repaymentIncome(ledgerId, monthKey) {
    const id = ledgerId || state.activeLedgerId;
    const mk = monthKey || App.fmt.monthKey(new Date());
    let sum = 0;
    const add = (t) => {
      if (t.type !== 'income') return;
      if (REPAY_INCOME_CATS.indexOf(t.categoryId) < 0) return;
      if (App.fmt.monthKey(new Date(t.date)) !== mk) return;
      sum += t.amountHKD;
    };
    state.transactions.forEach(t => { if (t.ledgerId === id) add(t); });
    groupFlows(id).forEach(add);
    return sum;
  }

  /** 期間收支（近 N 天）*/
  function periodTotals(ledgerId, sinceDays) {
    const id = ledgerId || state.activeLedgerId;
    const from = new Date(); from.setDate(from.getDate() - sinceDays);
    let income = 0, expense = 0;
    const add = (t) => {
      if (new Date(t.date) < from) return;
      if (t.type === 'income') income += t.amountHKD; else expense += t.amountHKD;
    };
    state.transactions.forEach(t => { if (t.ledgerId === id) add(t); });
    groupFlows(id).forEach(add);
    return { income, expense, net: income - expense };
  }

  function categorySpend(ledgerId, monthKey) {
    const id = ledgerId || state.activeLedgerId;
    const mk = monthKey || App.fmt.monthKey(new Date());
    const map = {};
    const add = (t) => {
      if (t.type !== 'expense') return;
      if (App.fmt.monthKey(new Date(t.date)) !== mk) return;
      map[t.categoryId] = (map[t.categoryId] || 0) + t.amountHKD;
    };
    state.transactions.forEach(t => { if (t.ledgerId === id) add(t); });
    groupFlows(id).forEach(add);
    return map;
  }

  function merchantRank(ledgerId, monthKey) {
    const id = ledgerId || state.activeLedgerId;
    const mk = monthKey || App.fmt.monthKey(new Date());
    const map = {};
    const add = (t) => {
      if (t.type !== 'expense') return;
      if (mk !== 'all' && App.fmt.monthKey(new Date(t.date)) !== mk) return;
      map[t.merchant] = (map[t.merchant] || 0) + t.amountHKD;
    };
    state.transactions.forEach(t => { if (t.ledgerId === id) add(t); });
    groupFlows(id).forEach(add);
    return Object.entries(map).sort((a, b) => b[1] - a[1]);
  }

  /**
   * 群組墊支／還款 → 現金流（僅用於金額統計，不影響帳戶餘額、不寫入交易清單）。
   * 簡化邏輯（不看方向，適用於所有群組）：
   *   - 還款（還錢） → 收入
   *   - 墊支（借錢） → 支出
   */
  function groupFlows(ledgerId) {
    const id = ledgerId || state.activeLedgerId;
    const out = [];
    state.groups.forEach(g => {
      if (g.ledgerId !== id) return;
      state.groupEntries.forEach(e => {
        if (e.groupId !== g.id) return;
        const amt = Number(e.amountHKD || 0);
        if (!amt) return;
        if (e.type === 'repayment') {
          out.push({ id: 'gf_' + e.id, date: e.date, type: 'income', amountHKD: amt, categoryId: 'grp_repay_in', merchant: g.name });
        } else {
          out.push({ id: 'gf_' + e.id, date: e.date, type: 'expense', amountHKD: amt, categoryId: 'grp_advance', merchant: g.name });
        }
      });
    });
    return out;
  }

  // ── 變更：帳本 ───────────────────────────────────────────
  function setActiveLedger(id) { state.activeLedgerId = id; notify('ledger'); }
  function setDisplayCurrency(cur) { state.displayCurrency = cur; notify('currency'); }
  function addLedger(name, icon, type) {
    const id = newId();
    state.ledgers.push({ id, name, icon: icon || '📁', type: type || 'daily', baseCurrency: 'HKD' });
    state.budgets[id] = { total: 0, categories: {} };
    notify('ledger'); return id;
  }

  // ── 變更：帳戶 ───────────────────────────────────────────
  function addAccount(a) {
    a.id = a.id || newId();
    // 記錄期初餘額，供「重算餘額」建立 餘額 = 期初 + 交易淨額 的不變式
    if (a.openingBalance == null) a.openingBalance = Number(a.balance) || 0;
    state.accounts.push(a); notify('account'); return a.id;
  }
  function updateAccount(id, patch) {
    const a = accountById(id); if (!a) return;
    // 手動改餘額時，同步平移期初餘額，避免之後重算把改動洗掉
    if (patch.balance != null && patch.balance !== a.balance) {
      const delta = Number(patch.balance) - Number(a.balance);
      a.openingBalance = Math.round(((Number(a.openingBalance) || 0) + delta) * 100) / 100;
    }
    Object.assign(a, patch); notify('account');
  }
  function deleteAccount(id) {
    state.accounts = state.accounts.filter(a => a.id !== id);
    markDeleted([id]);
    notify('account');
  }
  /** 從交易重算各帳戶餘額（餘額 = 期初餘額 + 該帳戶交易淨變動）。
   *  可修正「餘額與交易不一致」的情況（如舊版刪除未回補）。
   *  回傳被修正的帳戶數。 */
  function recalcBalances() {
    let changed = 0;
    state.accounts.forEach(a => {
      const net = txNetOfAccount(a);
      // 首次：以期初 = 目前餘額 − 交易淨額，確保第一次重算不會無故改動既有餘額
      if (a.openingBalance == null) a.openingBalance = Math.round((a.balance - net) * 100) / 100;
      const next = Math.round((Number(a.openingBalance) + net) * 100) / 100;
      if (next !== a.balance) { a.balance = next; changed++; }
    });
    notify('account');
    return changed;
  }

  // ── 變更：待驗證區 ───────────────────────────────────────
  function addStaging(item) {
    item.id = item.id || newId();
    // 待驗證項目需歸屬帳本（Supabase staging_items.ledger_id 為必填）
    if (!item.ledgerId) {
      const acct = item.accountId ? accountById(item.accountId) : null;
      item.ledgerId = acct ? acct.ledgerId : state.activeLedgerId;
    }
    item.amountHKD = item.amountHKD != null ? item.amountHKD : App.currency.toHKD(item.amount, item.currency);
    state.staging.unshift(item); notify('staging'); return item.id;
  }
  function updateStaging(id, patch) {
    const it = state.staging.find(s => s.id === id); if (!it) return;
    Object.assign(it, patch);
    if (patch.amount != null || patch.currency != null) {
      it.amountHKD = App.currency.toHKD(it.amount, it.currency);
    }
    notify('staging');
  }
  function removeStaging(id) { state.staging = state.staging.filter(s => s.id !== id); markDeleted([id]); notify('staging'); }

  /** 依交易類型對其帳戶餘額套用（sign=1 入帳）或反向沖銷（sign=-1）。
   *  入帳與刪除／還原共用同一套算法，確保餘額與交易始終對稱。 */
  function applyBalance(tx, sign) {
    const acct = accountById(tx.accountId);
    if (!acct) return;
    const amt = tx.amountHKD != null ? tx.amountHKD : App.currency.toHKD(tx.amount, tx.currency);
    const delta = (tx.type === 'income' ? amt : -amt) * (sign || 1);
    acct.balance = Math.round((acct.balance + App.currency.fromHKD(delta, acct.currency)) * 100) / 100;
  }

  /** 某帳戶所有正式交易 + 轉帳的淨變動（換算為該帳戶幣別）*/
  function txNetOfAccount(acct) {
    let net = 0;
    state.transactions.forEach(t => {
      if (t.accountId !== acct.id) return;
      const amt = t.amountHKD != null ? t.amountHKD : App.currency.toHKD(t.amount, t.currency);
      const delta = t.type === 'income' ? amt : -amt;
      net += App.currency.fromHKD(delta, acct.currency);
    });
    (state.transfers || []).forEach(tr => {
      if (tr.fromAccountId === acct.id || tr.toAccountId === acct.id) {
        net += transferNetOf(tr, acct);
      }
    });
    return Math.round(net * 100) / 100;
  }

  // ── 變更：帳戶轉帳（在兩個帳戶之間移動資金，不計入收入／支出）──
  /** 轉帳的港幣價值 */
  function transferHKD(tr) {
    return tr.amountHKD != null ? tr.amountHKD : App.currency.toHKD(tr.amount, tr.currency);
  }
  /** 該筆轉帳對某帳戶的淨影響（帳戶幣別）：轉出為負、轉入為正 */
  function transferNetOf(tr, acct) {
    const amt = transferHKD(tr);
    let v = 0;
    if (tr.fromAccountId === acct.id) v -= App.currency.fromHKD(amt, acct.currency);
    if (tr.toAccountId === acct.id) v += App.currency.fromHKD(amt, acct.currency);
    return v;
  }
  /** 依轉帳套用（sign=1）或反向沖銷（sign=-1）兩端帳戶餘額 */
  function applyTransferBalance(tr, sign) {
    const s = sign || 1;
    const from = accountById(tr.fromAccountId);
    const to = accountById(tr.toAccountId);
    if (from) from.balance = Math.round((from.balance + transferNetOf(tr, from) * s) * 100) / 100;
    if (to) to.balance = Math.round((to.balance + transferNetOf(tr, to) * s) * 100) / 100;
  }
  /** 某帳本的所有轉帳（最近日期在前）*/
  function transfersOf(ledgerId) {
    const id = ledgerId || state.activeLedgerId;
    return (state.transfers || [])
      .filter(tr => tr.ledgerId === id)
      .slice()
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  }
  /** 新增一筆帳戶轉帳，並同步兩端帳戶餘額 */
  function addTransfer(tr) {
    tr.id = tr.id || newId();
    tr.ledgerId = tr.ledgerId || state.activeLedgerId;
    tr.date = tr.date || App.fmt.date(new Date());
    tr.amountHKD = tr.amountHKD != null ? tr.amountHKD : App.currency.toHKD(tr.amount, tr.currency);
    state.transfers.push(tr);
    applyTransferBalance(tr, 1);
    notify('transfer'); return tr.id;
  }
  /** 刪除轉帳並反向沖銷兩端餘額 */
  function deleteTransfer(id) {
    const tr = (state.transfers || []).find(x => x.id === id);
    if (!tr) return false;
    state.transfers = state.transfers.filter(x => x.id !== id);
    applyTransferBalance(tr, -1);
    markDeleted([id]);
    notify('transfer'); return true;
  }

  /** 確認入帳：建立正式交易並套用帳戶餘額 */
  function postStaging(id) {
    const it = state.staging.find(s => s.id === id); if (!it) return null;
    const acct = accountById(it.accountId);
    const tx = {
      id: newId(),
      ledgerId: it.ledgerId || (acct ? acct.ledgerId : state.activeLedgerId),
      accountId: it.accountId, merchant: it.merchant, categoryId: it.categoryId,
      amount: it.amount, currency: it.currency, amountHKD: it.amountHKD,
      date: it.date, note: it.note || '', type: App.data.getCategory(it.categoryId).type,
      splits: it.splits || null, source: it.source || 'manual',
    };
    state.transactions.push(tx);
    if (it.loanAction) setLoanAction(tx.id, it.loanAction);
    applyBalance(tx, 1);
    state.staging = state.staging.filter(s => s.id !== id);
    markDeleted([id]);           // 已入帳 → 其他裝置不應再看到這筆待驗證項目
    notify('post'); return tx;
  }

  function postAllStaging(ids) {
    (ids || []).forEach(postStaging);
    notify('post');
  }

  // ── 變更：交易（手動直接入帳）─────────────────────────────
  function addTransaction(t) {
    t.id = t.id || newId();
    t.amountHKD = t.amountHKD != null ? t.amountHKD : App.currency.toHKD(t.amount, t.currency);
    t.type = t.type || App.data.getCategory(t.categoryId).type;
    t.ledgerId = t.ledgerId || state.activeLedgerId;
    state.transactions.push(t);
    if (t.loanAction) setLoanAction(t.id, t.loanAction);
    applyBalance(t, 1);
    notify('transaction'); return t.id;
  }
  /** 編輯既有交易：先以舊資料反向沖銷帳戶餘額，套用新欄位後再重新套用，
   *  確保帳戶餘額與交易始終對稱（即使改了金額、幣別、類型或帳戶）。 */
  function updateTransaction(id, patch) {
    const t = state.transactions.find(x => x.id === id);
    if (!t) return false;
    const before = Object.assign({}, t);
    applyBalance(before, -1);                 // 以舊資料沖銷舊帳戶的影響
    Object.assign(t, patch);
    if (patch.amount != null || patch.currency != null) {
      t.amountHKD = App.currency.toHKD(t.amount, t.currency);
    }
    if (patch.categoryId) t.type = App.data.getCategory(t.categoryId).type;
    if (patch.loanAction !== undefined) setLoanAction(id, patch.loanAction);
    applyBalance(t, 1);                        // 以新資料套用到（可能已變更的）帳戶
    notify('transaction'); return true;
  }

  // ── 垃圾桶：交易改為「軟刪除」，誤刪可還原 ─────────────────
  const TRASH_MAX = 100;

  function pushTrash(items) {
    if (!Array.isArray(state._trash)) state._trash = [];
    const at = new Date().toISOString();
    items.forEach(t => state._trash.unshift(Object.assign({}, t, { _deletedAt: at })));
    if (state._trash.length > TRASH_MAX) state._trash.length = TRASH_MAX;
  }

  function deleteTransaction(id) {
    const t = state.transactions.find(x => x.id === id);
    if (!t) return;
    state.transactions = state.transactions.filter(x => x.id !== id);
    applyBalance(t, -1);          // 對稱沖銷：刪除時把餘額加／減回去
    pushTrash([t]);
    clearLoanAction(id);
    markDeleted([id]);
    notify('transaction');
  }
  /** 批次刪除多筆交易（一次通知，供多選刪除使用） */
  function deleteTransactions(ids) {
    const set = new Set(ids || []);
    if (!set.size) return;
    const removed = state.transactions.filter(t => set.has(t.id));
    state.transactions = state.transactions.filter(t => !set.has(t.id));
    removed.forEach(t => applyBalance(t, -1));   // 逐筆對稱沖銷餘額
    pushTrash(removed);
    removed.forEach(t => clearLoanAction(t.id));
    markDeleted(Array.from(set));
    notify('transaction');
  }

  /** 垃圾桶清單（最近刪除在前）*/
  function trashOf() { return (state._trash || []).slice(); }
  /** 還原某筆已刪除的交易 */
  function restoreTrash(id) {
    const arr = state._trash || [];
    const i = arr.findIndex(t => t.id === id);
    if (i < 0) return false;
    const t = arr.splice(i, 1)[0];
    delete t._deletedAt;
    state.transactions.push(t);
    if (t.loanAction) setLoanAction(t.id, t.loanAction);
    unmarkDeleted(t.id);          // 還原後不再視為已刪除（否則同步時又會被過濾掉）
    applyBalance(t, 1);           // 還原時重新套用一次餘額變動
    notify('transaction');
    return true;
  }
  /** 永久刪除垃圾桶中的某一筆 */
  function purgeTrash(id) {
    const before = (state._trash || []).length;
    state._trash = (state._trash || []).filter(t => t.id !== id);
    if (state._trash.length !== before) notify('transaction');
  }
  /** 清空整個垃圾桶（無法還原）*/
  function clearTrash() { state._trash = []; notify('transaction'); }

  // ── 變更：自訂分類（含子分類，兩層）─────────────────────
  function customCategories() { return (state._customCats || []).slice(); }
  function addCustomCategory(def) {
    if (!Array.isArray(state._customCats)) state._customCats = [];
    const item = {
      id: 'c_' + newId().slice(0, 8),
      name: def.name || '自訂分類',
      icon: def.icon || '🏷️',
      type: def.type === 'income' ? 'income' : 'expense',
      color: def.color || '#38bdf8',
      parentId: def.parentId || null,
    };
    state._customCats.push(item);
    App.data.rebuild(state._customCats, state._removedCats);
    notify('category'); return item.id;
  }
  function updateCustomCategory(id, patch) {
    const it = (state._customCats || []).find(c => c.id === id);
    if (!it) return false;
    Object.assign(it, patch);
    App.data.rebuild(state._customCats, state._removedCats);
    notify('category'); return true;
  }
  /** 刪除自訂分類；若有子分類會一併移除。已記帳的交易分類將顯示為「未分類」。 */
  function deleteCustomCategory(id) {
    const before = (state._customCats || []).length;
    state._customCats = (state._customCats || []).filter(c => c.id !== id && c.parentId !== id);
    if (state._customCats.length === before) return false;
    App.data.rebuild(state._customCats, state._removedCats);
    notify('category'); return true;
  }

  // ── 變更：預設（內建）分類的刪除 / 還原（永久記憶於本機）────
  function removedCategories() { return (state._removedCats || []).slice(); }
  /** 刪除預設分類（記入 _removedCats，不再出現於選擇器）；其下的自訂子分類一併移除。 */
  function removeBuiltinCategory(id) {
    if (!Array.isArray(state._removedCats)) state._removedCats = [];
    if (!App.data.builtin.some(c => c.id === id) || state._removedCats.includes(id)) return false;
    state._removedCats.push(id);
    state._customCats = (state._customCats || []).filter(c => c.parentId !== id);
    App.data.rebuild(state._customCats, state._removedCats);
    notify('category'); return true;
  }
  /** 還原先前刪除的預設分類。 */
  function restoreBuiltinCategory(id) {
    const before = (state._removedCats || []).length;
    state._removedCats = (state._removedCats || []).filter(x => x !== id);
    if (state._removedCats.length === before) return false;
    App.data.rebuild(state._customCats, state._removedCats);
    notify('category'); return true;
  }

  // ── 人物名單（借錢清單用；可預先建立對象）──────────────────
  function peopleOf(ledgerId) {
    const id = ledgerId || state.activeLedgerId;
    return (state._people || []).filter(p => p.ledgerId === id);
  }
  function addPerson(name, ledgerId) {
    if (!Array.isArray(state._people)) state._people = [];
    name = String(name == null ? '' : name).trim();
    if (!name) return null;
    const id = ledgerId || state.activeLedgerId;
    if (state._people.some(p => p.ledgerId === id && p.name === name)) return null;
    const p = { id: newId(), name, ledgerId: id };
    state._people.push(p); notify('people'); return p.id;
  }
  function removePerson(pid) {
    state._people = (state._people || []).filter(p => p.id !== pid);
    notify('people');
  }

  // ── 變更：預算與目標 ─────────────────────────────────────
  function budgetOf(ledgerId) {
    const id = ledgerId || state.activeLedgerId;
    if (!state.budgets[id]) state.budgets[id] = { total: 0, categories: {} };
    return state.budgets[id];
  }
  function setBudgetTotal(ledgerId, v) { budgetOf(ledgerId).total = Number(v) || 0; notify('budget'); }
  function setCategoryBudget(ledgerId, catId, v) { budgetOf(ledgerId).categories[catId] = Number(v) || 0; notify('budget'); }
  function goalsOf(ledgerId) {
    const id = ledgerId || state.activeLedgerId;
    return state.goals.filter(g => g.ledgerId === id);
  }
  function addGoal(g) { g.id = g.id || newId(); state.goals.push(g); notify('goal'); }
  function updateGoal(id, patch) { const g = state.goals.find(x => x.id === id); if (g) { Object.assign(g, patch); notify('goal'); } }
  function deleteGoal(id) { state.goals = state.goals.filter(g => g.id !== id); markDeleted([id]); notify('goal'); }

  // ── 變更：群組 ───────────────────────────────────────────
  function groupsOf(ledgerId) {
    const id = ledgerId || state.activeLedgerId;
    return state.groups.filter(g => g.ledgerId === id);
  }
  function groupById(id) { return state.groups.find(g => g.id === id); }
  function groupEntriesOf(groupId) { return state.groupEntries.filter(e => e.groupId === groupId); }

  /** 找出群組中代表「我」的成員（優先 isMe 標記，其次名稱「我」，最後首位） */
  function myMemberOf(group) {
    const ms = (group && group.members) || [];
    if (!ms.length) return null;
    return ms.find(m => m.isMe) || ms.find(m => m.name === '我') || ms[0];
  }

  /** 跨所有群組彙總「我」的應收／應付淨額（HKD，另列顯示，不影響帳戶餘額） */
  function groupNetOf(ledgerId) {
    let receivable = 0, payable = 0;
    groupsOf(ledgerId).forEach(g => {
      const me = myMemberOf(g);
      if (!me) return;
      const net = App.settlement.netBalances(groupEntriesOf(g.id));
      const v = net[me.id] || 0;
      if (v > 0) receivable += v; else payable += -v;
    });
    receivable = Math.round(receivable * 100) / 100;
    payable = Math.round(payable * 100) / 100;
    return { receivable, payable, net: Math.round((receivable - payable) * 100) / 100 };
  }

  function addGroup(g) {
    g.id = g.id || newId();
    g.ledgerId = g.ledgerId || state.activeLedgerId;
    g.members = g.members || [];
    g.members.forEach(m => { if (!m.id || !isUuid(m.id)) m.id = newId(); });
    // 確保有且僅有一位代表「我」
    if (!g.members.some(m => m.isMe) && g.members[0]) g.members[0].isMe = true;
    state.groups.push(g); notify('group'); return g.id;
  }
  function addGroupEntry(e) { e.id = e.id || newId(); state.groupEntries.push(e); notify('group'); return e.id; }
  function updateGroupEntry(id, patch) {
    const e = state.groupEntries.find(x => x.id === id);
    if (!e) return false;
    Object.assign(e, patch);
    notify('group');
    return true;
  }
  function removeGroupEntry(id) { state.groupEntries = state.groupEntries.filter(e => e.id !== id); markDeleted([id]); notify('group'); }
  /** 刪除整個群組及其所有墊支 / 還款紀錄 */
  function removeGroup(id) {
    const gone = state.groupEntries.filter(e => e.groupId === id).map(e => e.id);
    state.groups = state.groups.filter(g => g.id !== id);
    state.groupEntries = state.groupEntries.filter(e => e.groupId !== id);
    markDeleted([id].concat(gone));
    notify('group');
  }

  /** 從群組刪除某位成員；同時移除涉及該成員的墊支 / 還款紀錄，避免清算失衡。
   *  防呆：不可刪除代表「我」的成員；刪除後群組至少須剩 2 位成員。
   *  回傳 { ok, msg }。 */
  function removeGroupMember(groupId, memberId) {
    const g = groupById(groupId);
    if (!g) return { ok: false, msg: '找不到群組' };
    const m = g.members.find(x => x.id === memberId);
    if (!m) return { ok: false, msg: '找不到成員' };
    const me = myMemberOf(g);
    if (me && m.id === me.id) return { ok: false, msg: '不可刪除代表「我」的成員' };
    if (g.members.length <= 2) return { ok: false, msg: '群組至少需要 2 位成員' };
    const involved = (e) => e.groupId === groupId &&
      (e.payer === memberId || e.from === memberId || e.to === memberId ||
        (e.shares && Object.prototype.hasOwnProperty.call(e.shares, memberId)));
    const gone = state.groupEntries.filter(involved).map(e => e.id);
    const n = gone.length;
    g.members = g.members.filter(x => x.id !== memberId);
    state.groupEntries = state.groupEntries.filter(e => !involved(e));
    markDeleted(gone);
    notify('group');
    return { ok: true, msg: '已刪除成員' + (n ? '，並移除 ' + n + ' 筆相關紀錄' : '') };
  }

  // ── 重設：清空為全新狀態（刪除所有資料）──────────────────
  function resetToEmpty() { state = emptyState(); notify('reset'); }

  return {
    init: load, get, subscribe, notify, replaceState, newId, isUuid, ledger, ledgerTransactions, accountById, accountsOf,
    stagingOf, accountHKD, netAssetsHKD, ledgerNetAssetsHKD, monthTotals, periodTotals, categorySpend, merchantRank, groupFlows, repaymentIncome,
    setActiveLedger, setDisplayCurrency, addLedger,
    addAccount, updateAccount, deleteAccount, recalcBalances,
    transfersOf, addTransfer, deleteTransfer,
    addStaging, updateStaging, removeStaging, postStaging, postAllStaging,
    addTransaction, deleteTransaction, deleteTransactions, updateTransaction,
    setLoanAction, clearLoanAction, markDeleted, unmarkDeleted,
    trashOf, restoreTrash, purgeTrash, clearTrash,
    customCategories, addCustomCategory, updateCustomCategory, deleteCustomCategory,
    removedCategories, removeBuiltinCategory, restoreBuiltinCategory,
    peopleOf, addPerson, removePerson,
    budgetOf, setBudgetTotal, setCategoryBudget, goalsOf, addGoal, updateGoal, deleteGoal,
    groupsOf, groupById, groupEntriesOf, addGroup, addGroupEntry, updateGroupEntry, removeGroupEntry, removeGroup, removeGroupMember, myMemberOf, groupNetOf,
    resetToEmpty,
  };
})();
