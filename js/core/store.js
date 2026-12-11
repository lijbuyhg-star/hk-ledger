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
      accounts: [], transactions: [], staging: [],
      budgets: { [ledId]: { total: 0, categories: {} } },
      goals: [], groups: [], groupEntries: [],
      activeLedgerId: ledId,
      displayCurrency: 'HKD',
      _meta: { version: VERSION, createdAt: new Date().toISOString() },
    };
  }

  function load() {
    const raw = safeGet();
    if (raw) {
      try { state = JSON.parse(raw); } catch (e) { state = emptyState(); }
      // 版本不符或結構異常時重置為乾淨狀態
      if (!state || !state.ledgers || !state._meta || state._meta.version !== VERSION) state = emptyState();
    } else {
      state = emptyState();
    }
    persist();
  }

  /** 以雲端資料整體取代本機狀態（供 sync.js 使用） */
  function replaceState(next) {
    if (!next || !next.ledgers || !next.ledgers.length) return;
    state = Object.assign(emptyState(), next);
    state._meta = { version: VERSION, createdAt: (state._meta && state._meta.createdAt) || new Date().toISOString() };
    if (!state.ledgers.some(l => l.id === state.activeLedgerId)) state.activeLedgerId = state.ledgers[0].id;
    notify('sync');
  }

  function persist() { safeSet(JSON.stringify(state)); }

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
    // staging 項目以 accountId 所屬帳本歸類
    const id = ledgerId || state.activeLedgerId;
    return state.staging.filter(s => {
      const acct = accountById(s.accountId);
      return acct ? acct.ledgerId === id : id === state.activeLedgerId;
    });
  }

  /** 帳戶餘額折算為 HKD */
  function accountHKD(acct) { return App.currency.toHKD(acct.balance, acct.currency); }

  /** 全資產港幣總淨資產（所有帳本）*/
  function netAssetsHKD() {
    return state.accounts.reduce((sum, a) => sum + accountHKD(a), 0);
  }

  /** 指定帳本之當前月收支（HKD）*/
  function monthTotals(ledgerId, monthKey) {
    const id = ledgerId || state.activeLedgerId;
    const mk = monthKey || App.fmt.monthKey(new Date());
    let income = 0, expense = 0;
    state.transactions.forEach(t => {
      if (t.ledgerId !== id) return;
      if (App.fmt.monthKey(new Date(t.date)) !== mk) return;
      if (t.type === 'income') income += t.amountHKD;
      else expense += t.amountHKD;
    });
    return { income, expense, net: income - expense };
  }

  /** 期間收支（近 N 天）*/
  function periodTotals(ledgerId, sinceDays) {
    const id = ledgerId || state.activeLedgerId;
    const from = new Date(); from.setDate(from.getDate() - sinceDays);
    let income = 0, expense = 0;
    state.transactions.forEach(t => {
      if (t.ledgerId !== id) return;
      if (new Date(t.date) < from) return;
      if (t.type === 'income') income += t.amountHKD; else expense += t.amountHKD;
    });
    return { income, expense, net: income - expense };
  }

  function categorySpend(ledgerId, monthKey) {
    const id = ledgerId || state.activeLedgerId;
    const mk = monthKey || App.fmt.monthKey(new Date());
    const map = {};
    state.transactions.forEach(t => {
      if (t.ledgerId !== id || t.type !== 'expense') return;
      if (App.fmt.monthKey(new Date(t.date)) !== mk) return;
      map[t.categoryId] = (map[t.categoryId] || 0) + t.amountHKD;
    });
    return map;
  }

  function merchantRank(ledgerId, monthKey) {
    const id = ledgerId || state.activeLedgerId;
    const mk = monthKey || App.fmt.monthKey(new Date());
    const map = {};
    state.transactions.forEach(t => {
      if (t.ledgerId !== id || t.type !== 'expense') return;
      if (mk !== 'all' && App.fmt.monthKey(new Date(t.date)) !== mk) return;
      map[t.merchant] = (map[t.merchant] || 0) + t.amountHKD;
    });
    return Object.entries(map).sort((a, b) => b[1] - a[1]);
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
    state.accounts.push(a); notify('account'); return a.id;
  }
  function updateAccount(id, patch) {
    const a = accountById(id); if (!a) return; Object.assign(a, patch); notify('account');
  }
  function deleteAccount(id) {
    state.accounts = state.accounts.filter(a => a.id !== id); notify('account');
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
  function removeStaging(id) { state.staging = state.staging.filter(s => s.id !== id); notify('staging'); }

  /** 確認入帳：扣除帳戶餘額並建立正式交易 */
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
    if (acct) {
      const delta = tx.type === 'income' ? it.amountHKD : -it.amountHKD;
      acct.balance = Math.round((acct.balance + App.currency.fromHKD(delta, acct.currency)) * 100) / 100;
    }
    state.staging = state.staging.filter(s => s.id !== id);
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
    const acct = accountById(t.accountId);
    if (acct) {
      const delta = t.type === 'income' ? t.amountHKD : -t.amountHKD;
      acct.balance = Math.round((acct.balance + App.currency.fromHKD(delta, acct.currency)) * 100) / 100;
    }
    notify('transaction'); return t.id;
  }
  function deleteTransaction(id) {
    state.transactions = state.transactions.filter(t => t.id !== id); notify('transaction');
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
  function removeGroupEntry(id) { state.groupEntries = state.groupEntries.filter(e => e.id !== id); notify('group'); }

  // ── 重設：清空為全新狀態（刪除所有資料）──────────────────
  function resetToEmpty() { state = emptyState(); notify('reset'); }

  return {
    init: load, get, subscribe, notify, replaceState, newId, isUuid, ledger, ledgerTransactions, accountById, accountsOf,
    stagingOf, accountHKD, netAssetsHKD, monthTotals, periodTotals, categorySpend, merchantRank,
    setActiveLedger, setDisplayCurrency, addLedger,
    addAccount, updateAccount, deleteAccount,
    addStaging, updateStaging, removeStaging, postStaging, postAllStaging,
    addTransaction, deleteTransaction,
    budgetOf, setBudgetTotal, setCategoryBudget, goalsOf, addGoal, updateGoal,
    groupsOf, groupById, groupEntriesOf, addGroup, addGroupEntry, removeGroupEntry, myMemberOf, groupNetOf,
    resetToEmpty,
  };
})();
