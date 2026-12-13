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
   *   - 把名字以 SHA-256 合成一個專屬 email（同名＝同帳號，且不可反推）。
   *   - 把「名字 + 密碼」以 PBKDF2-SHA256 加鹽派生為定長強密碼（非可逆、抗離線爆破）。
   * 亦相容舊有 Email 帳號：輸入含 @ 者一律視為 Email 直接使用。
   * 注意：派生方式已升級，舊有「名字＋密碼」帳號需重新註冊（同名即可，資料可匯出後再匯入）。
   * ──────────────────────────────────────────────────────── */
  const enc = new TextEncoder();
  function looksLikeEmail(v) { return String(v || '').indexOf('@') >= 0; }
  function hasSubtle() { return !!(window.crypto && crypto.subtle && crypto.subtle.importKey); }
  async function sha256Bytes(str) {
    const buf = await crypto.subtle.digest('SHA-256', enc.encode(str));
    return new Uint8Array(buf);
  }
  function toHex(bytes) { return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join(''); }

  /** 由名字合成 email（中文亦適用，同名必得同 email；以 SHA-256 取定長值不可反推）*/
  async function emailFor(name) {
    const n = String(name || '').trim().toLowerCase();
    const slug = n.replace(/[^a-z0-9]/g, '').slice(0, 24);
    if (!hasSubtle()) return legacyEmailFor(n);
    const hash = toHex(await sha256Bytes(n)).slice(0, 20);
    return (slug || 'u') + '-' + hash + '@hkledger.app';
  }

  /** 由「名字 + 原密碼」以 PBKDF2-SHA256 確定性派生為定長強密碼（登入／註冊一致）*/
  async function passwordBox(name, raw) {
    const n = String(name || '').trim().toLowerCase();
    if (!hasSubtle()) return legacyPasswordBox(n, raw);
    const base = n + '\u0000' + String(raw || '');
    const salt = await sha256Bytes('hkledger|' + n);
    const keyMat = await crypto.subtle.importKey('raw', enc.encode(base), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt, iterations: 120000, hash: 'SHA-256' }, keyMat, 256);
    return 'hk1$' + toHex(new Uint8Array(bits));
  }

  /* 舊版（非加密）派生：僅在無 Web Crypto 的舊環境作後備 */
  function legacyHashName(s) {
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
    return h.toString(36);
  }
  function legacyEmailFor(n) {
    const slug = n.replace(/[^a-z0-9]/g, '').slice(0, 24);
    return (slug || 'u') + '-' + legacyHashName(n) + '@hkledger.app';
  }
  function legacyPasswordBox(n, raw) {
    const base = n + '\u0000' + String(raw || '');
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
    const email = byEmail ? String(id).trim().toLowerCase() : await emailFor(id);
    const pw = byEmail ? password : await passwordBox(id, password);
    const r = await c.auth.signInWithPassword({ email, password: pw });
    // 兼容舊帳號：派生方式升級（9ada1fe）前建立、以「名稱＋密碼」註冊的帳號，
    // 其對應 email 與密碼皆不同。新方式失敗時，自動改用舊派生再試一次，
    // 讓舊用戶仍能登入並取回雲端資料（僅在首次失敗時觸發，不影響正常帳號）。
    if (r.error && !byEmail && /Invalid login credentials/i.test(r.error.message || '')) {
      const n = String(id).trim().toLowerCase();
      const r2 = await c.auth.signInWithPassword({ email: legacyEmailFor(n), password: legacyPasswordBox(n, password) });
      if (!r2.error) return r2;
    }
    return r;
  }
  /** 註冊（id 可為「名字」或 Email）*/
  async function signUp(id, password) {
    const c = getClient(); if (!c) throw new Error('Supabase 未設定');
    const byEmail = looksLikeEmail(id);
    if (!byEmail && String(password || '').length < 8) throw new Error('密碼至少 8 位，請加長一些');
    const email = byEmail ? String(id).trim().toLowerCase() : await emailFor(id);
    const pw = byEmail ? password : await passwordBox(id, password);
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
