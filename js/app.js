/* ============================================================
 * app.js — 啟動、路由、頂部導航、通用 UI（toast / modal / 設定）
 * ============================================================ */
window.App = window.App || {};

/* ── 通用 UI ─────────────────────────────────────────────── */
App.ui = (function () {
  let toastEl, calEl = null, calCtx = null;

  function toast(msg) {
    if (!toastEl) toastEl = document.getElementById('toast');
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastEl._t);
    toastEl._t = setTimeout(() => toastEl.classList.remove('show'), 2400);
  }

  let pendingConfirm = null;

  function openModal(title, html, onMount) {
    document.getElementById('modalTitle').textContent = title;
    const body = document.getElementById('modalBody');
    body.innerHTML = html;
    document.getElementById('overlay').classList.add('show');
    document.getElementById('modal').classList.add('show');
    if (onMount) onMount(body);
  }
  function closeModal() {
    // 若關閉時仍有未決的確認對話框，視為「取消」
    if (pendingConfirm) { const p = pendingConfirm; pendingConfirm = null; p(false); }
    document.getElementById('overlay').classList.remove('show');
    document.getElementById('modal').classList.remove('show');
  }

  /* ── 確認對話框（取代原生 confirm；在 iframe / PWA 亦可靠運作）──
   * 用法：const ok = await App.ui.confirm({ title, message, okText, cancelText, danger });
   * 亦可直接傳字串：await App.ui.confirm('確定刪除？') */
  function confirmDialog(opts) {
    const o = typeof opts === 'string' ? { message: opts } : (opts || {});
    const okText = o.okText || '確定';
    const cancelText = o.cancelText || '取消';
    return new Promise((resolve) => {
      pendingConfirm = resolve;
      openModal(o.title || '請確認操作', `
        <div class="confirm-msg">${esc(o.message || '').replace(/\n/g, '<br>')}</div>
        <div class="confirm-actions">
          <button class="btn ghost" id="cfCancel">${esc(cancelText)}</button>
          <button class="btn ${o.danger ? 'red' : 'primary'}" id="cfOk">${esc(okText)}</button>
        </div>`, (body) => {
        const settle = (v) => { const p = pendingConfirm; pendingConfirm = null; if (p) p(v); closeModal(); };
        body.querySelector('#cfOk').addEventListener('click', () => settle(true));
        body.querySelector('#cfCancel').addEventListener('click', () => settle(false));
      });
    });
  }

  /* ── 日曆選擇器（點擊任何 [data-cal] 欄位即彈出日曆）──────── */
  const DOW = ['一', '二', '三', '四', '五', '六', '日'];
  function closeCalendar() { if (calEl) { calEl.remove(); calEl = null; calCtx = null; } }
  function fmtYMD(d) { return App.fmt.date(d); }

  function openCalendar(anchor) {
    closeCalendar();
    const v = anchor.value;
    const base = (v && /^\d{4}-\d{2}-\d{2}$/.test(v)) ? new Date(v + 'T00:00:00') : new Date();
    calCtx = { anchor, view: new Date(base.getFullYear(), base.getMonth(), 1), selected: base };
    calEl = document.createElement('div');
    calEl.className = 'calp';
    document.body.appendChild(calEl);
    drawCalendar();
    positionCalendar(anchor);
    window.addEventListener('resize', () => { if (calCtx) positionCalendar(calCtx.anchor); }, { once: true });
  }

  function drawCalendar() {
    const { view, selected } = calCtx;
    const y = view.getFullYear(), m = view.getMonth();
    const startDow = (new Date(y, m, 1).getDay() + 6) % 7; // 週一為第一欄
    const days = new Date(y, m + 1, 0).getDate();
    const today = new Date();
    let cells = '';
    for (let i = 0; i < startDow; i++) cells += '<span class="calp-d out"></span>';
    for (let d = 1; d <= days; d++) {
      const isToday = today.getFullYear() === y && today.getMonth() === m && today.getDate() === d;
      const isSel = selected.getFullYear() === y && selected.getMonth() === m && selected.getDate() === d;
      cells += `<button type="button" class="calp-d${isToday ? ' today' : ''}${isSel ? ' sel' : ''}" data-d="${d}">${d}</button>`;
    }
    calEl.innerHTML = `
      <div class="calp-head">
        <button type="button" class="calp-nav" data-nav="-1">‹</button>
        <strong>${y} 年 ${m + 1} 月</strong>
        <button type="button" class="calp-nav" data-nav="1">›</button>
      </div>
      <div class="calp-dow">${DOW.map(d => `<span>${d}</span>`).join('')}</div>
      <div class="calp-grid">${cells}</div>
      <div class="calp-foot">
        <button type="button" class="btn sm" data-act="today">今天</button>
        <button type="button" class="btn sm ghost" data-act="clear">清除</button>
      </div>`;
    calEl.querySelectorAll('[data-nav]').forEach(b => b.addEventListener('click', () => {
      calCtx.view = new Date(calCtx.view.getFullYear(), calCtx.view.getMonth() + (+b.dataset.nav), 1);
      drawCalendar(); positionCalendar(calCtx.anchor);
    }));
    calEl.querySelectorAll('.calp-d[data-d]').forEach(b => b.addEventListener('click', () => {
      pick(new Date(calCtx.view.getFullYear(), calCtx.view.getMonth(), +b.dataset.d));
    }));
    calEl.querySelector('[data-act="today"]').addEventListener('click', () => pick(new Date()));
    calEl.querySelector('[data-act="clear"]').addEventListener('click', () => {
      const a = calCtx.anchor; a.value = ''; closeCalendar(); a.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }

  function pick(date) {
    const a = calCtx.anchor;
    a.value = fmtYMD(date);
    closeCalendar();
    a.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function positionCalendar(anchor) {
    const r = anchor.getBoundingClientRect();
    const w = 268, h = calEl.offsetHeight || 320;
    let left = r.left, top = r.bottom + 6;
    if (left + w > window.innerWidth - 8) left = window.innerWidth - w - 8;
    if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 6);
    calEl.style.left = Math.max(8, left) + 'px';
    calEl.style.top = top + 'px';
  }

  // 全域委派：點 [data-cal] 開日曆；點外面關閉
  function bindCalendar() {
    document.addEventListener('click', (e) => {
      const t = e.target.closest ? e.target.closest('[data-cal]') : null;
      if (t) { e.preventDefault(); e.stopPropagation(); openCalendar(t); return; }
      if (calEl && !calEl.contains(e.target)) closeCalendar();
    }, true);
  }

  /* ── 左滑顯示刪除（手指按住向左滑，露出刪除鈕）────────────
   * 使用方式：容器 <div class="swipe">，內含 <div class="swipe-inner">
   * 與一顆 <button class="swipe-del">；呼叫 App.ui.bindSwipe(root) 即可。 */
  const SWIPE_OPEN = 92;   // 露出的刪除鈕寬度（px）
  function bindSwipe(root) {
    (root || document).querySelectorAll('.swipe').forEach(el => {
      if (el._swipeBound) return;
      el._swipeBound = true;
      const inner = el.querySelector('.swipe-inner');
      if (!inner) return;
      let sx = 0, sy = 0, dx = 0, active = false, dir = null;
      const setOpen = (on) => el.classList.toggle('swiped', on);
      const closeOthers = () => (root || document).querySelectorAll('.swipe.swiped').forEach(o => { if (o !== el) o.classList.remove('swiped'); });

      const begin = (x, y) => { sx = x; sy = y; dx = 0; active = true; dir = null; inner.style.transition = 'none'; };
      const move = (x, y, e) => {
        if (!active) return;
        const mx = x - sx, my = y - sy;
        if (dir === null) {
          if (Math.abs(mx) < 6 && Math.abs(my) < 6) return;
          dir = Math.abs(mx) > Math.abs(my) ? 'h' : 'v';
          if (dir === 'h') el.classList.add('dragging');   // 確認是水平拖曳後才顯示紅色刪除鈕，避免待機時閃紅
        }
        if (dir === 'v') { active = false; el.classList.remove('dragging'); inner.style.transition = ''; inner.style.transform = ''; return; }
        if (e && e.cancelable) e.preventDefault();
        dx = (el.classList.contains('swiped') ? -SWIPE_OPEN : 0) + mx;
        if (dx > 0) dx = 0;
        if (dx < -SWIPE_OPEN - 28) dx = -SWIPE_OPEN - 28;
        inner.style.transform = 'translateX(' + dx + 'px)';
      };
      const end = () => {
        if (!active) return;
        active = false;
        el.classList.remove('dragging');
        inner.style.transition = '';
        inner.style.transform = '';
        if (dx < -SWIPE_OPEN / 2) { closeOthers(); setOpen(true); }
        else setOpen(false);
      };

      // 觸控拖曳（手機 / 平板）
      el.addEventListener('touchstart', (e) => {
        if (e.touches.length !== 1) return;
        const t = e.touches[0];
        begin(t.clientX, t.clientY);
      }, { passive: true });
      el.addEventListener('touchmove', (e) => {
        const t = e.touches[0];
        move(t.clientX, t.clientY, e);
      }, { passive: false });
      el.addEventListener('touchend', end);
      el.addEventListener('touchcancel', end);

      // 滑鼠拖曳（桌面）：按住向左拖曳同樣可露出刪除鈕
      const onMouseMove = (e) => move(e.clientX, e.clientY, e);
      const onMouseUp = () => {
        document.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('mouseup', onMouseUp);
        end();
      };
      el.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        if (e.target.closest && e.target.closest('button, a, label, input, select, textarea')) return;  // 讓按鈕 / 輸入框維持原行為
        begin(e.clientX, e.clientY);
        e.preventDefault();   // 避免拖曳時選取文字；click 事件仍會正常觸發
        document.addEventListener('mousemove', onMouseMove);
        document.addEventListener('mouseup', onMouseUp);
      });
    });
  }
  /** 收起所有已展開的左滑列（點擊空白處 / 換頁時呼叫）*/
  function closeSwipe(scope) {
    (scope || document).querySelectorAll('.swipe.swiped').forEach(el => el.classList.remove('swiped'));
  }

  return { toast, openModal, closeModal, confirm: confirmDialog, openCalendar, closeCalendar, bindCalendar, bindSwipe, closeSwipe };
})();
window.toast = App.ui.toast;

/* ── 路由 ────────────────────────────────────────────────── */
App.router = (function () {
  const items = [
    { id: 'dashboard', icon: '📊', label: '總覽' },
    { id: 'staging',   icon: '⏳', label: '待驗證區' },
    { id: 'input',     icon: '✍️', label: '記帳輸入' },
    { id: 'accounts',  icon: '🏦', label: '帳戶與預算' },
    { id: 'groups',    icon: '💳', label: '借錢清單' },
    { id: 'reports',   icon: '📈', label: '統計分析' },
    { id: 'chat',      icon: '🤖', label: 'AI 助手' },
  ];
  let current = 'dashboard';

  function buildNav() {
    const nav = document.getElementById('mainNav');
    nav.innerHTML = items.map(it => `<button data-id="${it.id}"><span class="ico">${it.icon}</span><span class="lbl">${it.label}</span><span class="badge-count" data-badge="${it.id}" style="display:none"></span></button>`).join('');
    nav.querySelectorAll('button').forEach(b => b.addEventListener('click', () => go(b.dataset.id)));
    bindNavDrag(nav);
  }

  /* 導航列可用滑鼠按住左右拖曳捲動（觸控裝置則由瀏覽器原生滑動處理）*/
  function bindNavDrag(nav) {
    if (!nav || nav._dragBound) return;
    nav._dragBound = true;
    let down = false, startX = 0, startLeft = 0, moved = false;
    nav.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      down = true; moved = false; startX = e.clientX; startLeft = nav.scrollLeft;
    });
    document.addEventListener('mousemove', (e) => {
      if (!down) return;
      const dx = e.clientX - startX;
      if (!moved && Math.abs(dx) > 6) moved = true;
      if (moved) { nav.scrollLeft = startLeft - dx; e.preventDefault(); }
    });
    document.addEventListener('mouseup', () => { down = false; });
    // 拖曳後避免誤觸分頁切換
    nav.addEventListener('click', (e) => {
      if (moved) { e.stopPropagation(); e.preventDefault(); moved = false; }
    }, true);
  }

  function updateNav() {
    const nav = document.getElementById('mainNav');
    nav.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.id === current));
    const n = App.store.stagingOf(App.store.get().activeLedgerId).length;
    const badge = nav.querySelector('[data-badge="staging"]');
    badge.style.display = n ? 'inline-block' : 'none';
    badge.textContent = n;
  }

  function go(id) {
    if (!App.views[id]) return;
    current = id;
    App.ui.closeSwipe();
    document.body.classList.remove('has-pickbar');   // 離開頁面時還原 FAB
    render();
    const view = document.getElementById('view');
    if (view) {
      view.classList.remove('view-enter'); void view.offsetWidth; view.classList.add('view-enter');
      view.scrollTo({ top: 0, behavior: 'smooth' });   // #view 才是捲動區域（非 window）
    }
  }

  function render() {
    const view = App.views[current];
    const root = document.getElementById('view');
    view.render(root);
    updateNav();
  }

  return { buildNav, updateNav, go, render, current: () => current };
})();

/* ── 頂部固定欄 ──────────────────────────────────────────── */
App.topbar = (function () {
  function renderLedgerSelect() {
    const sel = document.getElementById('ledgerSelect');
    const cur = App.store.get().activeLedgerId;
    sel.innerHTML = App.store.get().ledgers.map(l => `<option value="${l.id}" ${l.id === cur ? 'selected' : ''}>${esc(l.icon)} ${esc(l.name)}</option>`).join('');
  }
  function renderKPIs() {
    const fmt = App.fmt, S = App.store;
    const led = S.ledger();
    const t = S.monthTotals(led.id);
    document.getElementById('kpiRow').innerHTML = `
      <div class="kpi"><div class="lbl">本月總收入</div><div class="val green">${fmt.hkd(t.income)}</div></div>
      <div class="kpi"><div class="lbl">本月總支出</div><div class="val red">${fmt.hkd(t.expense)}</div></div>
      <div class="kpi"><div class="lbl">淨結餘</div><div class="val ${t.net >= 0 ? 'green' : 'red'}">${fmt.hkd(t.net)}</div></div>`;
    // 淨資產：與上方「本月收入／支出／淨結餘」等指標一致，只計算「當前帳本」，
    // 才會與「🏦 帳戶與預算」頁列出的帳戶餘額相符。多帳本時於 tooltip 顯示全帳本合計。
    const netHKD = S.ledgerNetAssetsHKD(led.id);
    const el = document.getElementById('kpiNetAssets');
    el.textContent = fmt.hkd(netHKD);
    const allHKD = S.netAssetsHKD();
    const multi = S.get().ledgers.length > 1;
    el.title = multi
      ? `當前帳本所有帳戶折港幣總和（全部帳本合計：${fmt.hkd(allHKD)}）`
      : '當前帳本所有帳戶折港幣總和';
  }
  function renderAll() { renderLedgerSelect(); renderKPIs(); }
  return { renderLedgerSelect, renderKPIs, renderAll };
})();

/* ── 登入 / 註冊門禁 ─────────────────────────────────────── */
App.auth = (function () {
  let mode = 'in';   // 'in' 登入 | 'up' 註冊
  let ready = false;

  const gate = () => document.getElementById('authGate');
  const card = () => document.getElementById('authCard');
  function required() { return App.supabase.isConfigured(); }

  function prettyErr(e) {
    const m = String((e && e.message) || e || '');
    if (/Invalid login credentials/i.test(m)) return '名稱或密碼不正確';
    if (/Email not confirmed/i.test(m)) return '此帳號尚未完成驗證。請到 Supabase → Authentication → Sign In / Providers → Email，關閉「Confirm email」，之後即可用名稱＋密碼直接登入。';
    if (/already registered|already been registered|User already/i.test(m)) return '此名稱已被使用，請直接切換到「登入」，或改用其他名稱';
    if (/Password should be at least|at least 6/i.test(m)) return '密碼太短，請加長一些';
    if (/rate limit|too many|over_email|for security purposes/i.test(m)) return 'Supabase 限制了驗證郵件的發送次數。請到 Supabase → Authentication → Sign In / Providers → Email，關閉「Confirm email」——之後改為完全不寄信，即可無限次註冊。';
    if (/Failed to fetch|NetworkError|fetch/i.test(m)) return '網絡連線失敗，請檢查網絡後重試';
    if (/invalid.*email|email.*invalid/i.test(m)) return '名稱無法轉換為有效帳號，請改用英數字名稱';
    return m || '發生未知錯誤';
  }

  function msg(text, kind) {
    const m = card() && card().querySelector('#authMsg');
    if (!m) return;
    m.className = 'auth-msg show ' + (kind || 'info');
    m.textContent = text;
  }

  function busy(on) {
    const c = card(); if (!c) return;
    const b = c.querySelector('#authGo');
    if (b) { b.disabled = on; b.innerHTML = on ? '<span class="auth-spin"></span>處理中…' : (mode === 'in' ? '登入' : '建立帳號'); }
    c.querySelectorAll('input').forEach(i => { i.disabled = on; });
  }

  function render() {
    const s = App.config.supabase;
    card().innerHTML = `
      <div class="auth-logo"></div>
      <div class="auth-h1">HK Ledger</div>
      <div class="auth-sub">香港多帳本記帳 · 登入後開啟屬於你的帳本</div>
      <div class="auth-tabs">
        <button type="button" data-m="in" class="${mode === 'in' ? 'active' : ''}">登入</button>
        <button type="button" data-m="up" class="${mode === 'up' ? 'active' : ''}">註冊</button>
      </div>
      <div class="auth-msg" id="authMsg"></div>
      <div class="field"><label>名稱</label>
        <input id="authName" type="text" autocomplete="username" autocapitalize="off" placeholder="輸入名稱" /></div>
      <div class="field"><label>密碼</label>
        <input id="authPass" type="password" autocomplete="${mode === 'in' ? 'current-password' : 'new-password'}" placeholder="輸入密碼" /></div>
      ${mode === 'up' ? '<div class="field"><label>確認密碼</label><input id="authPass2" type="password" autocomplete="new-password" placeholder="再輸入一次" /></div>' : ''}
      <button class="btn primary" id="authGo">${mode === 'in' ? '登入' : '建立帳號'}</button>
      <div class="auth-foot">${s.url ? '☁️ 只需「名稱 + 密碼」，不同帳號各自擁有獨立帳本資料' : '⚠️ 未設定雲端，資料僅存於本機'}</div>`;

    card().querySelectorAll('.auth-tabs button').forEach(b => b.addEventListener('click', () => {
      if (mode === b.dataset.m) return;
      mode = b.dataset.m; render();
    }));
    card().querySelector('#authGo').addEventListener('click', submit);
    card().querySelectorAll('input').forEach(i => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); }));
  }

  async function submit() {
    const c = card();
    const name = c.querySelector('#authName').value.trim();
    const pass = c.querySelector('#authPass').value;
    if (!name || !pass) return msg('請輸入名稱與密碼', 'err');
    if (mode === 'up' && c.querySelector('#authPass2').value !== pass) return msg('兩次輸入的密碼不一致', 'err');
    busy(true);
    try {
      const r = mode === 'in' ? await App.sync.signIn(name, pass) : await App.sync.signUp(name, pass);
      if (r && r.data && !r.data.session) {
        // 註冊未取得 session：Supabase 仍開啟「Confirm email」。先嘗試直接登入（該帳號若先前已確認即可進入）。
        try {
          const ri = await App.sync.signIn(name, pass);
          if (ri && ri.data && ri.data.session) { msg('登入成功，正在載入你的帳本…', 'ok'); return; }
        } catch (e2) {}
        mode = 'in'; render();
        msg('帳號已建立，但 Supabase 仍要求 Email 驗證。請到 Supabase → Authentication → Sign In / Providers → Email 關閉「Confirm email」，即可直接用名稱＋密碼登入（不再寄信、也無次數限制）。', 'err');
        return;
      }
      msg('登入成功，正在載入你的帳本…', 'ok');
    } catch (e) {
      busy(false);
      msg(prettyErr(e), 'err');
    }
  }

  function show() {
    if (gate()) gate().classList.remove('hidden');
    document.body.classList.add('auth-locked');
  }
  function hide() {
    if (gate()) gate().classList.add('hidden');
    document.body.classList.remove('auth-locked');
  }

  /** 重設登入卡為乾淨狀態（清掉殘留的訊息與「處理中」鎖定）*/
  function resetCard() {
    mode = 'in';
    render();
  }

  function start() {
    if (!required()) { hide(); return; }
    if (!ready) { ready = true; render(); }
    App.sync.onChange((st) => {
      if (st.signedIn) hide();
      else { show(); resetCard(); }   // 每次重新顯示門禁都重建卡片，避免殘留「處理中 / 登入成功…」狀態
    });
    if (App.sync.status().signedIn) hide(); else show();
  }

  return { start, render, required };
})();

/* ── 即時匯率檢視（頂欄「💱 即時匯率」按鈕開啟）────────────── */
function fxModalHtml() {
  const fmt = App.fmt, C = App.currency;
  const rates = C.getRates();
  const curs = C.list().filter(c => c !== 'HKD');
  const u = C.getLastUpdated();
  const upd = u
    ? `${u.getFullYear()}-${String(u.getMonth() + 1).padStart(2, '0')}-${String(u.getDate()).padStart(2, '0')} ${String(u.getHours()).padStart(2, '0')}:${String(u.getMinutes()).padStart(2, '0')}`
    : '尚未更新';
  return `
    <div class="muted tiny mb">1 外幣可兌換多少 HKD（僅供參考，實際以金融機構為準）。</div>
    <div class="fx-grid">${curs.map(c => `<div class="fx-item"><span class="cur">1 ${c}</span><span class="val">${fmt.symbol('HKD')}${fmt.num(rates[c], rates[c] < 1 ? 4 : 2)}</span></div>`).join('')}</div>
    <div class="flex between wrap mt">
      <span class="muted tiny">來源：${C.getSource()}<br>更新時間：${upd}</span>
      <button class="btn primary" id="fxModalRefresh">↻ 立即更新匯率</button>
    </div>`;
}
function openFxModal() {
  const mount = (body) => {
    const b = body.querySelector('#fxModalRefresh');
    if (!b) return;
    b.addEventListener('click', async () => {
      b.disabled = true; b.textContent = '更新中…';
      const r = await App.currency.fetchLive();
      if (r.ok) { App.topbar.renderKPIs(); toast('✅ 已更新即時匯率'); openFxModal(); }
      else { b.disabled = false; b.textContent = '↻ 立即更新匯率'; toast('⚠️ 更新失敗，沿用現有匯率：' + r.error); }
    });
  };
  App.ui.openModal('💱 即時匯率', fxModalHtml(), mount);
}
// 供總覽等處呼叫（頂欄已移除即時匯率按鈕）
App.openFxModal = openFxModal;

/* ── 分類管理（內建預設與自訂並存，最多兩層）──────────────── */
function openCategoryManager() {
  const S = App.store;
  const row = (c) => {
    const label = App.data.displayName(c.id);
    return `<div class="acct"><div class="name">${esc(c.icon)} ${esc(label)}${c.custom ? '' : ' <span class="badge">預設</span>'}</div>
      <div class="flex" style="gap:6px">
        ${c.custom ? `<button class="btn sm" data-ce="${c.id}">編輯</button>` : ''}
        <button class="btn sm ghost red" data-cd="${c.id}">刪除</button>
      </div></div>`;
  };
  const section = (title, list) => `<div class="section-title" style="font-size:.95rem">${title}（${list.length}）</div>
    ${list.length ? list.map(row).join('') : '<div class="muted tiny mb">（無）</div>'}`;
  const removed = S.removedCategories();
  const restoreRow = (id) => {
    const c = App.data.builtin.find(x => x.id === id);
    if (!c) return '';
    return `<button class="btn sm" data-cr="${id}">↩︎ 還原 ${esc(c.icon)} ${esc(c.name)}</button>`;
  };
  App.ui.openModal('🏷️ 管理分類', `
    <div class="muted tiny mb">預設與自訂分類並存；子分類歸在父分類之下（最多兩層）。刪除分類後，已使用該分類的舊交易會顯示為「未分類」。</div>
    ${section('支出分類', App.data.listFor('expense'))}
    ${section('收入分類', App.data.listFor('income'))}
    <hr style="border-color:var(--line);margin:14px 0" />
    <button class="btn primary" id="cmAdd">＋ 新增自訂分類</button>
    ${removed.length ? `<div class="section-title" style="font-size:.95rem;margin-top:14px">已刪除的預設分類（可還原）</div>
      <div class="flex wrap" style="gap:6px">${removed.map(restoreRow).join('')}</div>` : ''}`, (body) => {
    body.querySelector('#cmAdd').addEventListener('click', () => openCategoryEditor(null));
    body.querySelectorAll('[data-ce]').forEach(b => b.addEventListener('click', () => openCategoryEditor(b.dataset.ce)));
    body.querySelectorAll('[data-cr]').forEach(b => b.addEventListener('click', () => {
      S.restoreBuiltinCategory(b.dataset.cr);
      toast('已還原分類');
      openCategoryManager();
    }));
    body.querySelectorAll('[data-cd]').forEach(b => b.addEventListener('click', async () => {
      const id = b.dataset.cd;
      const it = App.data.categoryMap[id];
      const isCustom = !!(it && it.custom);
      const kids = App.data.childrenOf(id).length;
      const ok = await App.ui.confirm({
        title: '刪除分類',
        message: `確定刪除「${it ? it.name : ''}」？${kids ? '其 ' + kids + ' 個子分類也會一併刪除。' : ''}${isCustom ? '' : '（此為預設分類，日後可於此還原。）'}`,
        okText: '刪除', danger: true,
      });
      if (!ok) return;
      if (isCustom) S.deleteCustomCategory(id); else S.removeBuiltinCategory(id);
      toast('已刪除分類');
      openCategoryManager();
    }));
  });
}

function openCategoryEditor(id) {
  const S = App.store, D = App.data;
  const cats = S.customCategories();
  const cur = id ? cats.find(c => c.id === id) : null;
  const isEdit = !!cur;
  let type = cur ? cur.type : 'expense';

  const parentOptions = (t) => {
    // 上層分類只能是「沒有父分類」的項目（維持兩層），且排除自己
    const list = D.listFor(t).filter(c => !c.parentId && (!cur || c.id !== cur.id));
    return `<option value="">（無，建立為上層分類）</option>` +
      list.map(c => `<option value="${c.id}" ${cur && cur.parentId === c.id ? 'selected' : ''}>${esc(c.icon)} ${esc(c.name)}</option>`).join('');
  };

  App.ui.openModal(isEdit ? '編輯自訂分類' : '新增自訂分類', `
    <div class="row">
      <div class="field"><label>名稱</label><input id="ceName" value="${cur ? esc(cur.name) : ''}" placeholder="例：咖啡" /></div>
      <div class="field" style="max-width:110px"><label>圖示</label><input id="ceIcon" value="${cur ? esc(cur.icon) : '🏷️'}" maxlength="2" /></div>
    </div>
    <div class="row">
      <div class="field"><label>類型</label><select id="ceType">
        <option value="expense" ${type === 'expense' ? 'selected' : ''}>支出</option>
        <option value="income" ${type === 'income' ? 'selected' : ''}>收入</option>
      </select></div>
      <div class="field"><label>上層分類（可建立子分類）</label><select id="ceParent">${parentOptions(type)}</select></div>
    </div>
    <div class="field"><label>顏色</label><input id="ceColor" type="color" value="${cur ? esc(cur.color) : '#38bdf8'}" style="height:38px" /></div>
    <div class="flex between mt">
      <button class="btn ghost" id="ceCancel">返回</button>
      <button class="btn primary" id="ceSave">${isEdit ? '儲存' : '建立'}</button>
    </div>`, (body) => {
    body.querySelector('#ceType').addEventListener('change', (e) => {
      type = e.target.value;
      body.querySelector('#ceParent').innerHTML = parentOptions(type);
    });
    body.querySelector('#ceCancel').addEventListener('click', () => openCategoryManager());
    body.querySelector('#ceSave').addEventListener('click', () => {
      const name = body.querySelector('#ceName').value.trim();
      if (!name) return toast('請輸入分類名稱');
      const def = {
        name: name,
        icon: body.querySelector('#ceIcon').value.trim() || '🏷️',
        type: body.querySelector('#ceType').value,
        parentId: body.querySelector('#ceParent').value || null,
        color: body.querySelector('#ceColor').value || '#38bdf8',
      };
      if (isEdit) { S.updateCustomCategory(cur.id, def); toast('已更新分類'); }
      else { S.addCustomCategory(def); toast('已新增分類'); }
      openCategoryManager();
    });
  });
}
App.ui.openCategoryManager = openCategoryManager;

/* ── 編輯交易（交易明細 / 總覽近期交易共用）──────────────────
 * 表單涵蓋手動表單的所有輸入項：日期、商戶、帳戶、金額、幣別、分類、借貸對象、備註。 */
function openTxEditor(id) {
  const S = App.store, D = App.data, C = App.currency;
  const t = S.get().transactions.find(x => x.id === id);
  if (!t) { toast('找不到此交易'); return; }

  const accounts = S.get().accounts.filter(a => a.ledgerId === t.ledgerId);
  const acctOpts = accounts.map(a => `<option value="${a.id}" ${a.id === t.accountId ? 'selected' : ''}>${esc(a.name)} (${a.currency})</option>`).join('')
    || '<option value="">（尚無帳戶）</option>';

  const curList = (C && C.list) ? C.list().slice() : ['HKD', 'JPY', 'USD', 'CNY'];
  if (curList.indexOf(t.currency) < 0) curList.unshift(t.currency);
  const curOpts = curList.map(c => `<option value="${c}" ${c === t.currency ? 'selected' : ''}>${c}</option>`).join('');

  const catOpt = (c) => `<option value="${c.id}" ${c.id === t.categoryId ? 'selected' : ''}>${esc(c.icon)} ${c.parentId ? '↳ ' : ''}${esc(c.name)}</option>`;
  const catOpts = `<optgroup label="💸 支出">${D.listFor('expense').map(catOpt).join('')}</optgroup>
    <optgroup label="💰 收入">${D.listFor('income').map(catOpt).join('')}</optgroup>`;

  const isLoanCat = D.isLoanCat;
  const prevAction = D.isLoanCat(t.categoryId) ? D.loanActionOf(t) : null;

  App.ui.openModal('✏️ 編輯交易', `
    <div class="row">
      <div class="field"><label>日期（點擊由日曆選擇）</label><input id="teDate" data-cal readonly value="${esc(t.date)}" placeholder="點擊選擇日期" /></div>
      <div class="field"><label>商戶 / 說明</label><input id="teMerchant" value="${esc(t.merchant)}" placeholder="例：大家樂" /></div>
    </div>
    <div class="row">
      <div class="field"><label>帳戶</label><select id="teAccount">${acctOpts}</select></div>
      <div class="field"><label>金額</label><input type="number" step="0.01" id="teAmount" value="${t.amount}" /></div>
      <div class="field"><label>幣別</label><select id="teCurrency">${curOpts}</select></div>
    </div>
    <div class="field"><label>分類</label><select id="teCategory">${catOpts}</select></div>
    <div class="row">
      <div class="field hidden" id="teLenderWrap"><label>借出 / 借入對象 <span class="muted tiny">（僅借貸分類適用）</span></label><input id="teLender" value="${esc(isLoanCat(t.categoryId) ? t.merchant : '')}" placeholder="例：阿明 / 陳太" /></div>
      <div class="field"><label>備註</label><input id="teNote" value="${esc(t.note || '')}" placeholder="（可選）" /></div>
    </div>
    <div class="notice">儲存後會更新此交易並自動調整帳戶餘額，不會另建新紀錄。</div>
    <div class="flex between mt">
      <button class="btn ghost" id="teCancel">取消</button>
      <button class="btn primary" id="teSave">儲存變更</button>
    </div>`, (body) => {
    const $ = (s) => body.querySelector(s);
    const syncLoan = () => $('#teLenderWrap').classList.toggle('hidden', !isLoanCat($('#teCategory').value));
    $('#teCategory').addEventListener('change', syncLoan);
    syncLoan();
    $('#teCancel').addEventListener('click', () => App.ui.closeModal());
    $('#teSave').addEventListener('click', () => {
      const accountId = $('#teAccount').value;
      const categoryId = $('#teCategory').value;
      const amount = parseFloat($('#teAmount').value);
      if (!accountId) return toast('請選擇帳戶');
      if (!amount || amount <= 0) return toast('請輸入有效金額');
      const currency = $('#teCurrency').value || 'HKD';
      const type = D.getCategory(categoryId).type;
      const isLoan = isLoanCat(categoryId);
      const lender = $('#teLender').value.trim();
      const merchantField = $('#teMerchant').value.trim();
      // 借貸分類：以「借出/借入對象」作為商戶（人物），與手動表單一致
      const merchant = (isLoan && lender) ? lender : (merchantField || (type === 'income' ? '收入' : '手動支出'));
      // 借貸動作：盡量沿用原本動作（借出/還錢/借入/收回）；若類別收支方向改變或原非借貸，改用預設。
      let loanAction = null;
      if (isLoan) {
        const pa = prevAction && D.loanActions[prevAction];
        loanAction = (pa && pa.isIncome === (type === 'income')) ? prevAction : (type === 'income' ? 'collect' : 'lend');
      }
      S.updateTransaction(id, {
        accountId, categoryId, amount, currency, merchant, type, loanAction,
        date: $('#teDate').value || App.fmt.date(new Date()),
        note: $('#teNote').value.trim(),
      });
      App.ui.closeModal();
      toast('✅ 已更新交易');
    });
  });
}
App.ui.openTxEditor = openTxEditor;

/* ── 分享結算連結（base64url 編碼，唯讀檢視）──────────────── */
App.share = {
  encode(obj) {
    const bytes = new TextEncoder().encode(JSON.stringify(obj));
    let bin = ''; bytes.forEach(b => { bin += String.fromCharCode(b); });
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  },
  decode(str) {
    let s = String(str).replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    const bin = atob(s);
    const bytes = Uint8Array.from(bin, ch => ch.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  },
};

/** 顯示他人分享的唯讀結算清單 */
function showSharedSettlement(d) {
  const fmt = App.fmt;
  const nameOf = (id) => { const m = (d.m || []).find(x => x.id === id); return m ? m.name : id; };
  App.ui.openModal('🔗 分享的結算清單', `
    <div class="notice mb">此為他人分享的<b>唯讀</b>結算清單，金額以分享當時為準${d.d ? '（建立於 ' + esc(d.d) + '）' : ''}。不會匯入或改動你的帳本資料。</div>
    <div class="section-title" style="font-size:1rem">👥 ${esc(d.n || '群組')}：各成員淨額 <span class="sub">正=應收，負=應付</span></div>
    ${(d.m || []).map(m => {
      const v = (d.net || {})[m.id] || 0;
      return `<div class="acct"><div class="name">${esc(m.name)}</div>
        <span class="${v > 0 ? 'pos' : (v < 0 ? 'neg' : '')}" style="font-weight:800">${v > 0 ? '+' : ''}${fmt.hkd(v)}</span></div>`;
    }).join('')}
    <div class="section-title" style="font-size:1rem mt">🧮 最佳清算路徑 <span class="sub">最少轉帳次數</span></div>
    ${(d.t || []).length ? (d.t || []).map(t => `<div class="acct"><div class="name">${esc(nameOf(t.from))} <span class="muted">→</span> ${esc(nameOf(t.to))}</div>
        <b>${fmt.hkd(t.amount)}</b></div>`).join('') : '<div class="notice">無需轉帳（已平帳）。</div>'}`, null);
}

/** 若網址帶 ?settle=… 則顯示唯讀結算清單；回傳是否為分享檢視 */
function handleShareParam() {
  let p = null;
  try { p = new URLSearchParams(location.search).get('settle'); } catch (e) {}
  if (!p) return false;
  let data;
  try { data = App.share.decode(p); }
  catch (e) { toast('⚠️ 分享連結格式錯誤，無法顯示'); return false; }
  showSharedSettlement(data);
  return true;
}

/* ── 事件綁定與啟動 ──────────────────────────────────────── */
function bindTopbar() {
  document.getElementById('ledgerSelect').addEventListener('change', (e) => App.store.setActiveLedger(e.target.value));
  document.getElementById('btnNewLedger').addEventListener('click', () => {
    App.ui.openModal('新增帳本', `
      <div class="row"><div class="field"><label>名稱</label><input id="nlName" placeholder="例：歐洲之旅" /></div>
      <div class="field"><label>圖示</label><input id="nlIcon" value="📁" maxlength="2" /></div></div>
      <div class="field"><label>類型</label><select id="nlType">
        <option value="daily">日常</option><option value="travel">旅行</option><option value="shared">合租/共享</option></select></div>
      <button class="btn primary" id="nlSave">建立並切換</button>`, (body) => {
      body.querySelector('#nlSave').addEventListener('click', () => {
        const id = App.store.addLedger(body.querySelector('#nlName').value.trim() || '新帳本', body.querySelector('#nlIcon').value, body.querySelector('#nlType').value);
        App.store.setActiveLedger(id);
        App.ui.closeModal(); toast('已建立帳本');
      });
    });
  });
  document.getElementById('btnSettings').addEventListener('click', openSettings);
  const btnFx = document.getElementById('btnFx');
  if (btnFx) btnFx.addEventListener('click', openFxModal);
  document.getElementById('modalClose').addEventListener('click', App.ui.closeModal);
  document.getElementById('overlay').addEventListener('click', App.ui.closeModal);

  const theme = document.getElementById('btnTheme');
  if (theme) theme.addEventListener('click', toggleTheme);

  // 點擊左滑列以外的任何位置 → 收起已展開的刪除鈕
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.swipe.swiped')) App.ui.closeSwipe();
  });

  const fab = document.getElementById('fabManual');
  if (fab) fab.addEventListener('click', () => App.views.input.openManualEntry());
}

/* ── 主題（淺色 / 深色背景）──────────────────────────────── */
function currentTheme() {
  try { const t = localStorage.getItem('hk_theme'); if (t === 'light' || t === 'dark') return t; } catch (e) {}
  return 'dark';
}
function applyTheme(t) {
  document.documentElement.setAttribute('data-theme', t);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', t === 'light' ? '#f3f5fb' : '#0b1020');
  const btn = document.getElementById('btnTheme');
  if (btn) { btn.textContent = t === 'light' ? '☀️' : '🌙'; btn.title = t === 'light' ? '切換為深色背景' : '切換為淺色背景'; }
  try { localStorage.setItem('hk_theme', t); } catch (e) {}
}
function toggleTheme() {
  applyTheme(currentTheme() === 'light' ? 'dark' : 'light');
  App.topbar.renderAll();
  App.router.render();
}

/* ── 頂欄使用者資訊（已移入設定選單中顯示）────────────────── */

function openSettings() {
  const g = App.config.ai, s = App.config.supabase;
  const keyNow = App.ai.getOverride() || g.apiKey;
  const sy = App.sync.status();
  const cloud = sy.signedIn ? `
    <div class="notice mb">👤 目前登入：<b>${esc(sy.name || sy.email || '已登入')}</b>
      <div class="tiny mt">${esc(sy.text)}</div></div>
    <div class="flex wrap mb">
      <button class="btn" id="sbPull">⬇ 立即從雲端重新載入</button>
      <button class="btn red ghost" id="sbOut">登出</button>
    </div>` : `
    <div class="notice mb">${esc(sy.text)}</div>
    <div class="row">
      <div class="field"><label>名稱</label><input id="sbName" placeholder="輸入名稱" autocomplete="username" /></div>
      <div class="field"><label>密碼</label><input id="sbPass" type="password" autocomplete="current-password" /></div>
    </div>
    <div class="flex wrap mb">
      <button class="btn primary" id="sbIn">登入並同步</button>
      <button class="btn" id="sbUp">註冊新帳號</button>
    </div>`;
  App.ui.openModal('設定', `
    <div class="field"><label>NVIDIA API Key（僅存於本機 localStorage；留空則用 config.js 預設）</label>
      <input id="setKey" value="${esc(keyNow)}" /></div>
    <div class="row">
      <div class="field"><label>模型</label><input id="setModel" value="${esc(g.model)}" /></div>
      <div class="field"><label>&nbsp;</label><button class="btn" id="setTest">🔌 測試連線</button></div>
    </div>
    <div id="setTestOut" class="notice" style="display:none"></div>
    <hr style="border-color:var(--line);margin:16px 0" />
    <div class="section-title" style="font-size:1rem;margin-top:0">☁️ 雲端同步（Supabase）</div>
    ${cloud}
    <details><summary class="muted tiny">進階：Supabase 連線設定</summary>
      <div class="row mt">
        <div class="field"><label>Supabase URL</label><input id="setSbUrl" value="${esc(s.url)}" placeholder="https://xxxx.supabase.co" /></div>
        <div class="field"><label>Publishable / anon key（公開金鑰，可放前端）</label><input id="setSbKey" value="${esc(s.anonKey)}" /></div>
      </div>
    </details>
    <hr style="border-color:var(--line);margin:16px 0" />
    <div class="section-title" style="font-size:1rem">🏷️ 自訂分類</div>
    <div class="flex wrap mb">
      <button class="btn" id="setCats">管理自訂分類（含子分類）</button>
    </div>
    <div class="muted tiny mb">新增你自己的支出／收入分類，並可建立兩層的子分類。</div>
    <hr style="border-color:var(--line);margin:16px 0" />
    <div class="section-title" style="font-size:1rem">💾 資料備份與還原</div>
    <div class="flex wrap mb">
      <button class="btn" id="setExport">⬇ 匯出備份 (JSON)</button>
      <button class="btn" id="setImport">⬆ 匯入備份</button>
      <input type="file" id="setImportFile" accept="application/json,.json" class="hidden" />
    </div>
    <div class="muted tiny mb">備份包含所有帳本、帳戶、交易、預算、目標、群組與垃圾桶內容。匯入會「覆蓋」目前本機資料。</div>
    <div class="flex between mt">
      <button class="btn red ghost" id="setReset">清空本機資料</button>
      <button class="btn primary" id="setSave">儲存設定</button>
    </div>
    <div class="notice mt">金鑰僅保存在你瀏覽器的 localStorage。正式上線請改用 Supabase Edge Function 代理呼叫（<code>supabase/functions/ai</code>），避免前端外洩金鑰並繞過瀏覽器 CORS 限制。<b>secret key 切勿填入前端。</b></div>`, (body) => {
    body.querySelector('#setTest').addEventListener('click', async () => {
      App.ai.setKey(body.querySelector('#setKey').value.trim());
      const out = body.querySelector('#setTestOut');
      out.style.display = 'block'; out.textContent = '測試中…';
      const r = await App.ai.test();
      out.textContent = r.ok ? ('✅ 連線成功：' + r.message) : ('❌ 失敗：' + r.message);
    });

    body.querySelector('#setCats').addEventListener('click', openCategoryManager);

    const doAuth = async (fn, label) => {
      const name = body.querySelector('#sbName').value.trim();
      const pass = body.querySelector('#sbPass').value;
      if (!name || !pass) return toast('請輸入名稱與密碼');
      toast(label + '中…');
      try {
        const r = await fn(name, pass);
        if (r && r.data && !r.data.session) {
          try {
            const ri = await App.sync.signIn(name, pass);
            if (ri && ri.data && ri.data.session) { App.ui.closeModal(); toast('✅ 已登入，正在載入雲端資料…'); return; }
          } catch (e2) {}
          toast('已建立帳號，但 Supabase 仍要求 Email 驗證。請關閉 Confirm email（Authentication → Sign In / Providers → Email）');
          return;
        }
        App.ui.closeModal();
        toast('✅ 已登入，正在載入雲端資料…');
      } catch (e) {
        toast('❌ ' + (e.message || e));
      }
    };
    const bIn = body.querySelector('#sbIn');
    const bUp = body.querySelector('#sbUp');
    const bOut = body.querySelector('#sbOut');
    const bPull = body.querySelector('#sbPull');
    if (bIn) bIn.addEventListener('click', () => doAuth(App.sync.signIn, '登入'));
    if (bUp) bUp.addEventListener('click', () => doAuth(App.sync.signUp, '註冊'));
    if (bOut) bOut.addEventListener('click', async () => {
      await App.sync.signOut(); App.ui.closeModal(); toast('已登出（本機資料保留）');
    });
    if (bPull) bPull.addEventListener('click', async () => {
      toast('重新載入雲端資料…'); await App.sync.reload(); App.ui.closeModal(); toast('✅ 已載入');
    });

    // ── 資料備份：匯出 JSON 檔 ─────────────────────────────
    body.querySelector('#setExport').addEventListener('click', () => {
      try {
        const data = JSON.stringify(App.store.get(), null, 2);
        const stamp = App.fmt.date(new Date()).replace(/\//g, '-');
        const blob = new Blob([data], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = 'hkledger-backup-' + stamp + '.json';
        document.body.appendChild(a); a.click(); document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        toast('✅ 已匯出備份');
      } catch (e) { toast('❌ 匯出失敗：' + (e.message || e)); }
    });
    // ── 資料還原：讀取 JSON → 覆蓋本機資料 ──────────────────
    const impFile = body.querySelector('#setImportFile');
    body.querySelector('#setImport').addEventListener('click', () => impFile.click());
    impFile.addEventListener('change', () => {
      const f = impFile.files && impFile.files[0];
      if (!f) return;
      const reader = new FileReader();
      reader.onload = async () => {
        let parsed;
        try { parsed = JSON.parse(reader.result); }
        catch (e) { toast('❌ 檔案格式錯誤，非有效 JSON'); return; }
        if (!parsed || !Array.isArray(parsed.ledgers) || !parsed.ledgers.length) {
          toast('❌ 備份內容不完整（缺少帳本）'); return;
        }
        // 結構正規化：缺少或型別錯誤的集合補成空值，避免還原後呼叫端拋錯
        ['accounts', 'transactions', 'transfers', 'staging', 'goals', 'groups', 'groupEntries',
          '_trash', '_customCats', '_removedCats', '_people'].forEach(k => {
          if (!Array.isArray(parsed[k])) parsed[k] = [];
        });
        if (!parsed.budgets || typeof parsed.budgets !== 'object') parsed.budgets = {};
        const ok = await App.ui.confirm({
          title: '匯入備份',
          message: '將以備份檔覆蓋目前本機所有資料（帳本、帳戶、交易、預算、目標、群組）。\n此動作無法復原，確定要繼續？',
          okText: '確定匯入', danger: true,
        });
        if (!ok) { impFile.value = ''; return; }
        App.store.replaceState(parsed);
        if (App.sync && App.sync.pushNow) { try { App.sync.pushNow(); } catch (e) {} }
        App.topbar.renderAll(); App.router.render(); App.ui.closeModal();
        toast('✅ 備份已還原');
      };
      reader.onerror = () => toast('❌ 讀取檔案失敗');
      reader.readAsText(f);
    });

    body.querySelector('#setSave').addEventListener('click', () => {
      App.ai.setKey(body.querySelector('#setKey').value.trim());
      App.config.ai.model = body.querySelector('#setModel').value.trim() || g.model;
      const url = body.querySelector('#setSbUrl').value.trim();
      const key = body.querySelector('#setSbKey').value.trim();
      const changed = (url !== s.url || key !== s.anonKey);
      App.config.supabase.url = url;
      App.config.supabase.anonKey = key;
      App.ui.closeModal(); toast('設定已儲存');
      if (changed) { App.supabase.reset(); App.sync.boot(); }
    });
    body.querySelector('#setReset').addEventListener('click', async () => {
      const ok = await App.ui.confirm({
        title: '清空本機資料',
        message: '確定要清空本機資料？\n帳本、帳戶、交易、預算、目標、群組將全部刪除且無法復原（雲端資料不受影響）。',
        okText: '確定清空', danger: true,
      });
      if (!ok) return;
      App.store.resetToEmpty(); App.ui.closeModal();
      // 已登入時，清空後立即自雲端重新載入，呼應對話框「雲端資料不受影響」
      // （reset 不會回寫雲端，見 core/sync.js）
      const signedIn = App.sync && App.sync.isSignedIn && App.sync.isSignedIn();
      if (signedIn) { try { await App.sync.reload(); } catch (e) {} }
      App.topbar.renderAll(); App.router.render();
      toast(signedIn ? '已清空本機資料，並自雲端重新載入' : '已清空本機資料');
    });
  });
}

function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

/* ── 全域重新渲染（store 變更時）────────────────────────── */
function bindStore() {
  App.store.subscribe(() => {
    App.topbar.renderAll();
    App.router.render();
  });
  App.currency.onChange(() => {
    // 僅更新頂部指標，避免重繪正在輸入的表單而清空內容
    App.topbar.renderKPIs();
  });
}

/* ── 啟動 ────────────────────────────────────────────────── */
function boot() {
  App.store.init();
  applyTheme(currentTheme());
  App.router.buildNav();
  bindTopbar();
  bindStore();
  App.ui.bindCalendar();
  App.topbar.renderAll();
  App.router.go('dashboard');

  // 登入門禁（未設定 Supabase 時自動略過，直接進入本機模式）。
  // 一律先過門禁：分享連結不再解除登入，避免未登入就取得寫入權限。
  App.auth.start();

  // 分享結算連結：網址帶 ?settle=… 時，於門禁之上疊一層唯讀清單（純前端解碼，不讀雲端、不寫入）
  handleShareParam();

  // 開機即抓取一次即時匯率（失敗則沿用預設表，不影響其他功能）
  App.currency.fetchLive().then(r => { if (r.ok) App.topbar.renderKPIs(); });

  // 啟動雲端同步（未設定 Supabase 時自動略過）
  if (App.supabase.isConfigured()) {
    App.sync.boot().catch(e => console.warn('[sync] 啟動失敗：', e));
  }

  registerSW();

  console.log('%c HK Ledger 已啟動 ', 'background:#38bdf8;color:#04121f;border-radius:4px',
    '\n資料模式：' + (App.supabase.isConfigured() ? 'Supabase 雲端同步（登入後啟用）' : '本機 localStorage'),
    '\nAI：' + (App.supabase.isConfigured() ? 'NVIDIA（經 Supabase 代理）' : (App.ai.key() ? 'NVIDIA（前端直連）' : '未設定')),
    '\n匯率來源：' + App.currency.getSource());
}

/* ── PWA：Service Worker 註冊（可離線開啟、可加入主畫面）──── */
function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(e => console.warn('[sw] 註冊失敗：', e));
  });
}

document.addEventListener('DOMContentLoaded', boot);
