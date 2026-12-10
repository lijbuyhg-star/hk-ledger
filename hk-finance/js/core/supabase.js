/* ============================================================
 * supabase.js — Supabase 可選同步層
 * 未設定 URL/anonKey 時，App 自動以本機 localStorage 示範模式運作。
 * 載入 @supabase/supabase-js（CDN）後即可啟用雲端同步。
 * 對應資料表請見 supabase/schema.sql。
 * ============================================================ */
window.App = window.App || {};
App.supabase = (function () {
  let client = null;

  function isConfigured() {
    const s = App.config.supabase;
    return !!(s.url && s.anonKey);
  }

  function getClient() {
    if (client) return client;
    if (!isConfigured()) return null;
    if (!window.supabase || !window.supabase.createClient) {
      console.warn('[supabase] 尚未載入 supabase-js，略過雲端同步');
      return null;
    }
    client = window.supabase.createClient(App.config.supabase.url, App.config.supabase.anonKey);
    return client;
  }

  /** 清除快取連線（設定變更後重新建立）*/
  function reset() { client = null; }

  /** 目前 session（未登入回傳 null）*/
  async function getSession() {
    const c = getClient(); if (!c) return null;
    const { data } = await c.auth.getSession();
    return data && data.session ? data.session : null;
  }

  /** 監聽登入狀態變化 */
  function onAuthChange(cb) {
    const c = getClient(); if (!c) return;
    c.auth.onAuthStateChange((event, session) => { try { cb(event, session); } catch (e) { console.error(e); } });
  }

  /** 目前登入使用者（未設定時回傳 null）*/
  async function currentUser() {
    const c = getClient(); if (!c) return null;
    const { data } = await c.auth.getUser();
    return data && data.user ? data.user : null;
  }

  /* ── 名字 + 密碼 帳號（免 Email）────────────────────────────
   * 使用者只需輸入「名字 + 密碼」。底層仍用 Supabase 的 Email/Password：
   *   - 把名字確定性合成一個專屬 email（同名＝同帳號）。
   *   - 把密碼確定性包裝成固定長度字串，長度/內容皆不受限（不強制 6 位或數字）。
   * 亦相容舊有 Email 帳號：輸入含 @ 者一律視為 Email 直接使用。
   * ──────────────────────────────────────────────────────── */
  function looksLikeEmail(v) { return String(v || '').indexOf('@') >= 0; }
  function hashName(s) {
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
    return h.toString(36);
  }
  /** 由名字合成 email（中文亦適用，同名必得同 email）*/
  function emailFor(name) {
    const n = String(name || '').trim().toLowerCase();
    const slug = n.replace(/[^a-z0-9]/g, '').slice(0, 24);
    return (slug || 'u') + '-' + hashName(n) + '@hkledger.app';
  }
  /** 由「名字 + 原密碼」確定性包裝為固定長度密碼（登入／註冊一致）*/
  function passwordBox(name, raw) {
    const base = String(name || '').trim().toLowerCase() + '\u0000' + String(raw || '');
    let a = 5381, b = 52711;
    for (let i = 0; i < base.length; i++) {
      const c = base.charCodeAt(i);
      a = ((a << 5) + a + c) >>> 0;
      b = ((b << 5) + b + c + 7) >>> 0;
    }
    return 'hk' + a.toString(36) + b.toString(36) + 'Zq7';
  }
  /** 由使用者物件取得顯示名稱（優先用註冊時記錄的名字）*/
  function displayNameOf(u) {
    if (!u) return '';
    const md = u.user_metadata || {};
    if (md.display_name) return md.display_name;
    const em = u.email || '';
    return em ? em.split('@')[0] : '';
  }

  /** 登入（id 可為「名字」或 Email；密碼為使用者原輸入）*/
  async function signIn(id, password) {
    const c = getClient(); if (!c) throw new Error('Supabase 未設定');
    const byEmail = looksLikeEmail(id);
    const email = byEmail ? String(id).trim().toLowerCase() : emailFor(id);
    const pw = byEmail ? password : passwordBox(id, password);
    return c.auth.signInWithPassword({ email, password: pw });
  }
  /** 註冊（id 可為「名字」或 Email）*/
  async function signUp(id, password) {
    const c = getClient(); if (!c) throw new Error('Supabase 未設定');
    const byEmail = looksLikeEmail(id);
    const email = byEmail ? String(id).trim().toLowerCase() : emailFor(id);
    const pw = byEmail ? password : passwordBox(id, password);
    return c.auth.signUp({
      email, password: pw,
      options: { data: { display_name: byEmail ? '' : String(id).trim() } },
    });
  }
  async function signOut() {
    const c = getClient(); if (!c) return;
    // 使用 local scope：只清除本機 session，不需網路亦必定成功，避免登出卡住
    try { await c.auth.signOut({ scope: 'local' }); }
    catch (e) { console.warn('[supabase] signOut 失敗，已改為僅清除本機 session：', (e && e.message) || e); }
  }

  /** 載入遠端資料為本機 state 格式（呼叫端負責 merge 進 store）*/
  async function fetchAll() {
    const c = getClient(); if (!c) return null;
    const tables = ['ledgers', 'accounts', 'categories', 'transactions', 'staging_items', 'budgets', 'savings_goals', 'groups', 'group_members', 'group_entries'];
    const out = {};
    for (const t of tables) {
      const { data, error } = await c.from(t).select('*');
      if (error) { console.warn('[supabase] 讀取 ' + t + ' 失敗：', error.message); continue; }
      out[t] = data;
    }
    return out;
  }

  /** 將一筆本機交易寫回雲端（可於 postStaging / addTransaction 後呼叫）*/
  async function upsertTransaction(tx) {
    const c = getClient(); if (!c) return;
    await c.from('transactions').upsert(tx);
  }

  /** 把待驗證項目寫回雲端 */
  async function upsertStaging(item) {
    const c = getClient(); if (!c) return;
    await c.from('staging_items').upsert(item);
  }

  return { isConfigured, getClient, reset, getSession, onAuthChange, currentUser, signIn, signUp, signOut, emailFor, displayNameOf, fetchAll, upsertTransaction, upsertStaging };
})();
