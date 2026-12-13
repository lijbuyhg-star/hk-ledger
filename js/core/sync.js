/* ============================================================
 * sync.js — Supabase 雲端同步層
 * 把本機 state（core/store.js）與 Supabase 正規化資料表雙向同步：
 *   pull()  ：登入後從雲端載入並整體取代本機狀態
 *   pushNow()：本機任何變更後（防抖）把所有資料連線寫回雲端
 * 對應資料表與 RLS 見 supabase/schema.sql。未設定 Supabase 時完全不作用。
 * ============================================================ */
window.App = window.App || {};
App.sync = (function () {
  const TABLES = ['ledgers', 'accounts', 'transactions', 'staging_items', 'budgets', 'savings_goals', 'groups', 'group_members', 'group_entries'];
  const listeners = [];

  let userId = null;
  let email = '';
  let displayName = '';
  let bound = false;         // 是否已綁定 store 變更監聽
  let loadedFor = null;      // 已完成雲端載入的使用者
  let applying = false;      // 正在套用雲端資料（避免回寫造成迴圈）
  let pushing = false;
  let pending = false;
  let timer = null;
  let lastError = '';
  let lastSyncAt = null;

  function cl() { return App.supabase.getClient(); }
  function on() { return App.supabase.isConfigured(); }
  function num(v) { const n = Number(v); return isNaN(n) ? 0 : n; }
  function nowText() {
    const d = lastSyncAt || new Date();
    return App.fmt.pad(d.getHours()) + ':' + App.fmt.pad(d.getMinutes()) + ':' + App.fmt.pad(d.getSeconds());
  }

  function status() {
    if (!on()) return { on: false, signedIn: false, email: '', name: '', text: '未設定 Supabase（目前為本機 localStorage 模式）' };
    if (!userId) return { on: true, signedIn: false, email: '', name: '', text: '已連上 Supabase，尚未登入。登入後即開始雲端同步。' };
    let text = '已登入 ' + (displayName || email) + '，資料持續同步中（最後 ' + nowText() + '）';
    if (lastError) text += '｜最近錯誤：' + lastError;
    return { on: true, signedIn: true, email, name: displayName, text, lastError };
  }
  function emit() { listeners.forEach(fn => { try { fn(status()); } catch (e) {} }); }
  function onChange(fn) { listeners.push(fn); }

  // ── 本機 → 遠端 欄位對應 ─────────────────────────────────
  function toRemoteLedger(l, uid) { return { id: l.id, user_id: uid, name: l.name, icon: l.icon || '📁', type: l.type || 'daily', base_currency: l.baseCurrency || 'HKD' }; }
  function toRemoteAccount(a) { return { id: a.id, ledger_id: a.ledgerId, name: a.name, acct_group: a.group || 'bank', institution: a.institution || null, currency: a.currency || 'HKD', balance: num(a.balance), historical_rate: num(a.historicalRate) || 1 }; }
  function toRemoteTx(t, acctIds, catIds) {
    return {
      id: t.id, ledger_id: t.ledgerId,
      account_id: acctIds.has(t.accountId) ? t.accountId : null,
      category_id: catIds.has(t.categoryId) ? t.categoryId : null,
      merchant: t.merchant || null, amount: num(t.amount), currency: t.currency || 'HKD',
      amount_hkd: num(t.amountHKD), date: t.date || App.fmt.date(new Date()),
      note: t.note || null, type: t.type || 'expense', source: t.source || 'manual',
      splits: t.splits || null,
    };
  }
  function toRemoteStaging(x, acctIds, catIds) {
    return {
      id: x.id, ledger_id: x.ledgerId,
      account_id: acctIds.has(x.accountId) ? x.accountId : null,
      category_id: catIds.has(x.categoryId) ? x.categoryId : null,
      source: x.source || 'AI', confidence: x.confidence === 'low' ? 'low' : 'high',
      merchant: x.merchant || null, amount: num(x.amount), currency: x.currency || 'HKD',
      amount_hkd: num(x.amountHKD), date: x.date || App.fmt.date(new Date()),
      note: x.note || null, raw_text: x.rawText || null, splits: x.splits || null,
      ai_explain: x.explain || null,
    };
  }

  // ── 遠端 → 本機 state ────────────────────────────────────
  function mapIn(r) {
    const ledgers = (r.ledgers || []).map(x => ({ id: x.id, name: x.name, icon: x.icon || '📁', type: x.type || 'daily', baseCurrency: x.base_currency || 'HKD' }));
    const accounts = (r.accounts || []).map(x => ({ id: x.id, ledgerId: x.ledger_id, name: x.name, group: x.acct_group || 'bank', institution: x.institution || '', currency: x.currency || 'HKD', balance: num(x.balance), historicalRate: num(x.historical_rate) || 1 }));
    const transactions = (r.transactions || []).map(x => ({ id: x.id, ledgerId: x.ledger_id, accountId: x.account_id, categoryId: x.category_id, merchant: x.merchant || '', amount: num(x.amount), currency: x.currency || 'HKD', amountHKD: num(x.amount_hkd), date: x.date, note: x.note || '', type: x.type || 'expense', source: x.source || 'manual', splits: x.splits || null }));
    const staging = (r.staging_items || []).map(x => ({ id: x.id, ledgerId: x.ledger_id, accountId: x.account_id, categoryId: x.category_id, source: x.source || 'AI', confidence: x.confidence || 'high', merchant: x.merchant || '', amount: num(x.amount), currency: x.currency || 'HKD', amountHKD: num(x.amount_hkd), date: x.date, note: x.note || '', rawText: x.raw_text || '', splits: x.splits || null, explain: x.ai_explain || '' }));
    const budgets = {};
    (r.budgets || []).forEach(x => { budgets[x.ledger_id] = { total: num(x.total), categories: x.categories || {} }; });
    const goals = (r.savings_goals || []).map(x => ({ id: x.id, ledgerId: x.ledger_id, name: x.name, icon: x.icon || '🎯', target: num(x.target), saved: num(x.saved), deadline: x.deadline || '' }));
    const memByGroup = {};
    (r.group_members || []).forEach(m => { (memByGroup[m.group_id] = memByGroup[m.group_id] || []).push({ id: m.id, name: m.name }); });
    const groups = (r.groups || []).map(g => ({ id: g.id, ledgerId: g.ledger_id, name: g.name, members: memByGroup[g.id] || [] }));
    const groupEntries = (r.group_entries || []).map(e => {
      const shares = e.shares || {};
      const keys = Object.keys(shares);
      // 還款紀錄以 description='還款' + payer_id=from + shares={to:amount} 儲存，讀回時還原為 repayment
      if (e.description === '還款' && keys.length === 1) {
        return { id: e.id, groupId: e.group_id, date: e.date, desc: '還款', type: 'repayment', from: e.payer_id, to: keys[0], amountHKD: num(e.amount_hkd) };
      }
      return { id: e.id, groupId: e.group_id, date: e.date, desc: e.description || '', payer: e.payer_id, amountHKD: num(e.amount_hkd), shares };
    });

    // 盡量沿用目前的活動帳本，避免每次同步／重載後被重設為第一個帳本
    const curActive = App.store.get().activeLedgerId;
    const activeLedgerId = (curActive && ledgers.some(l => l.id === curActive)) ? curActive : (ledgers.length ? ledgers[0].id : null);
    return {
      ledgers, accounts, transactions, staging, budgets, goals, groups, groupEntries,
      activeLedgerId,
      displayCurrency: App.store.get().displayCurrency || 'HKD',
      _meta: { version: 3, createdAt: new Date().toISOString() },
    };
  }

  // ── 讀取 ─────────────────────────────────────────────────
  async function pull() {
    const c = cl(); if (!c) return null;
    const rows = {};
    for (const t of TABLES) {
      const { data, error } = await c.from(t).select('*');
      if (error) { lastError = t + '（' + error.message + '）'; console.warn('[sync] 讀取 ' + t + ' 失敗：', error.message); rows[t] = []; continue; }
      rows[t] = data || [];
    }
    return mapIn(rows);
  }

  async function upsert(c, table, rows, onConflict) {
    if (!rows.length) return;
    const { error } = await c.from(table).upsert(rows, { onConflict: onConflict || 'id' });
    if (error) { lastError = table + '（' + error.message + '）'; console.warn('[sync] 寫入 ' + table + ' 失敗：', error.message); }
  }

  async function prune(c, table, keepIds, idCol) {
    const col = idCol || 'id';
    const { data, error } = await c.from(table).select(col);
    if (error) return;
    const keep = new Set(keepIds);
    const dead = (data || []).map(row => row[col]).filter(v => !keep.has(v));
    if (dead.length) {
      const { error: e2 } = await c.from(table).delete().in(col, dead);
      if (e2) { lastError = table + '（' + e2.message + '）'; console.warn('[sync] 刪除 ' + table + ' 失敗：', e2.message); }
    }
  }

  // ── 寫入（整批 upsert + 清理已刪除列）────────────────────
  async function pushNow() {
    const c = cl(); if (!c || !userId) return;
    if (pushing) { pending = true; return; }
    pushing = true;
    try {
      const s = App.store.get();
      const ledIds = new Set(s.ledgers.map(l => l.id));
      const myAccts = s.accounts.filter(a => ledIds.has(a.ledgerId));
      const acctIds = new Set(myAccts.map(a => a.id));
      const catIds = new Set(App.data.categories.map(x => x.id));
      const myTx = s.transactions.filter(t => ledIds.has(t.ledgerId));
      const myStg = s.staging.filter(x => ledIds.has(x.ledgerId));
      const myGoals = s.goals.filter(g => ledIds.has(g.ledgerId));
      const myGroups = s.groups.filter(g => ledIds.has(g.ledgerId));
      const grpIds = new Set(myGroups.map(g => g.id));
      const myEntries = s.groupEntries.filter(e => grpIds.has(e.groupId));

      // 依外鍵順序：ledgers → accounts → transactions / staging → 其餘
      await upsert(c, 'ledgers', s.ledgers.map(l => toRemoteLedger(l, userId)));
      await upsert(c, 'accounts', myAccts.map(toRemoteAccount));
      await upsert(c, 'transactions', myTx.map(t => toRemoteTx(t, acctIds, catIds)));
      await upsert(c, 'staging_items', myStg.map(x => toRemoteStaging(x, acctIds, catIds)));
      await upsert(c, 'budgets', s.ledgers.map(l => ({ ledger_id: l.id, total: num((s.budgets[l.id] || {}).total), categories: (s.budgets[l.id] || {}).categories || {} })), 'ledger_id');
      await upsert(c, 'savings_goals', myGoals.map(g => ({ id: g.id, ledger_id: g.ledgerId, name: g.name, icon: g.icon || '🎯', target: num(g.target), saved: num(g.saved), deadline: g.deadline || null })));
      await upsert(c, 'groups', myGroups.map(g => ({ id: g.id, ledger_id: g.ledgerId, name: g.name })));
      const members = [];
      myGroups.forEach(g => (g.members || []).forEach(m => members.push({ id: m.id, group_id: g.id, name: m.name })));
      await upsert(c, 'group_members', members);
      const memIds = new Set(members.map(m => m.id));
      await upsert(c, 'group_entries', myEntries.map(e => {
        if (e.type === 'repayment') {
          // 還款：以 payer=from、shares={to:amount} 儲存，數學上等同還款效果
          return { id: e.id, group_id: e.groupId, date: e.date || App.fmt.date(new Date()), description: '還款', payer_id: memIds.has(e.from) ? e.from : null, amount_hkd: num(e.amountHKD), shares: { [e.to]: num(e.amountHKD) } };
        }
        return { id: e.id, group_id: e.groupId, date: e.date || App.fmt.date(new Date()), description: e.desc || '', payer_id: memIds.has(e.payer) ? e.payer : null, amount_hkd: num(e.amountHKD), shares: e.shares || {} };
      }));

      // 清理本機已刪除、雲端仍存在的列（子表先刪，避免外鍵阻擋）
      await prune(c, 'group_entries', myEntries.map(e => e.id));
      await prune(c, 'group_members', members.map(m => m.id));
      await prune(c, 'groups', myGroups.map(g => g.id));
      await prune(c, 'staging_items', myStg.map(x => x.id));
      await prune(c, 'transactions', myTx.map(t => t.id));
      await prune(c, 'savings_goals', myGoals.map(g => g.id));
      await prune(c, 'accounts', myAccts.map(a => a.id));
      await prune(c, 'budgets', s.ledgers.map(l => l.id), 'ledger_id');
      await prune(c, 'ledgers', s.ledgers.map(l => l.id));

      lastError = '';
      lastSyncAt = new Date();
    } catch (e) {
      lastError = String((e && e.message) || e);
      console.warn('[sync] 推送失敗：', e);
    } finally {
      pushing = false;
      emit();
      if (pending) { pending = false; schedule(300); }
    }
  }

  function schedule(ms) {
    if (!on() || !userId || applying) return;
    clearTimeout(timer);
    timer = setTimeout(() => { pushNow(); }, ms == null ? 1000 : ms);
  }

  // ── 登入狀態處理 ─────────────────────────────────────────
  async function handleSession(session) {
    const u = session && session.user;
    if (!u) { userId = null; email = ''; displayName = ''; loadedFor = null; lastError = ''; emit(); return; }
    email = u.email || '';
    displayName = App.supabase.displayNameOf(u);
    if (loadedFor === u.id) { userId = u.id; emit(); return; }
    const switching = !!loadedFor && loadedFor !== u.id;
    userId = u.id;
    emit();
    // 切換帳號：先清空本機，避免把上一個帳號的資料寫入新帳號
    if (switching) { applying = true; App.store.resetToEmpty(); applying = false; }
    const remote = await pull();
    if (!remote) { emit(); return; }
    if (remote.ledgers.length) {
      applying = true;
      App.store.replaceState(remote);
      applying = false;
      lastSyncAt = new Date();
    } else {
      // 雲端空白 → 把本機現有資料上傳
      await pushNow();
    }
    loadedFor = u.id;
    emit();
  }

  async function boot() {
    if (!on()) return;
    if (!bound) { bound = true; App.store.subscribe(() => schedule()); }
    // 延後處理，避免在 supabase 的 auth 回呼中直接再呼叫 API 造成死鎖
    App.supabase.onAuthChange((_event, session) => { setTimeout(() => { handleSession(session); }, 0); });
  }

  async function signIn(e, p) { const r = await App.supabase.signIn(e, p); if (r.error) throw r.error; return r; }
  async function signUp(e, p) { const r = await App.supabase.signUp(e, p); if (r.error) throw r.error; return r; }
  async function signOut() {
    try { await App.supabase.signOut(); } catch (e) { console.warn('[sync] signOut：', e); }
    // 清空本機並重置登入狀態，確保不同帳號資料互相隔離
    applying = true; App.store.resetToEmpty(); applying = false;
    userId = null; email = ''; displayName = ''; loadedFor = null; lastError = '';
    emit();
  }
  async function reload() { if (userId) { loadedFor = null; const s = await App.supabase.getSession(); await handleSession(s); } }

  return { boot, pull, pushNow, schedule, reload, signIn, signUp, signOut, status, onChange, isSignedIn: () => !!userId };
})();
