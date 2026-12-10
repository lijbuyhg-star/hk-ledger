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

  function openModal(title, html, onMount) {
    document.getElementById('modalTitle').textContent = title;
    const body = document.getElementById('modalBody');
    body.innerHTML = html;
    document.getElementById('overlay').classList.add('show');
    document.getElementById('modal').classList.add('show');
    if (onMount) onMount(body);
  }
  function closeModal() {
    document.getElementById('overlay').classList.remove('show');
    document.getElementById('modal').classList.remove('show');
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

  return { toast, openModal, closeModal, openCalendar, closeCalendar, bindCalendar };
})();
window.toast = App.ui.toast;

/* ── 路由 ────────────────────────────────────────────────── */
App.router = (function () {
  const items = [
    { id: 'dashboard', icon: '📊', label: '總覽' },
    { id: 'staging',   icon: '⏳', label: '待驗證區' },
    { id: 'input',     icon: '✍️', label: '記帳輸入' },
    { id: 'accounts',  icon: '🏦', label: '帳戶與預算' },
    { id: 'groups',    icon: '👥', label: '群組清算' },
    { id: 'reports',   icon: '📈', label: '統計分析' },
  ];
  let current = 'dashboard';

  function buildNav() {
    const nav = document.getElementById('mainNav');
    nav.innerHTML = items.map(it => `<button data-id="${it.id}"><span class="ico">${it.icon}</span><span class="lbl">${it.label}</span><span class="badge-count" data-badge="${it.id}" style="display:none"></span></button>`).join('');
    nav.querySelectorAll('button').forEach(b => b.addEventListener('click', () => go(b.dataset.id)));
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
    render();
    const view = document.getElementById('view');
    if (view) { view.classList.remove('view-enter'); void view.offsetWidth; view.classList.add('view-enter'); }
    window.scrollTo({ top: 0, behavior: 'smooth' });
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
    sel.innerHTML = App.store.get().ledgers.map(l => `<option value="${l.id}" ${l.id === cur ? 'selected' : ''}>${l.icon} ${l.name}</option>`).join('');
  }
  function renderCurrencySelect() {
    const sel = document.getElementById('curSelect');
    const cur = App.store.get().displayCurrency;
    sel.innerHTML = App.currency.list().map(c => `<option value="${c}" ${c === cur ? 'selected' : ''}>${c}</option>`).join('');
  }
  function renderKPIs() {
    const fmt = App.fmt, S = App.store;
    const led = S.ledger();
    const t = S.monthTotals(led.id);
    document.getElementById('kpiRow').innerHTML = `
      <div class="kpi"><div class="lbl">本月總收入</div><div class="val green">${fmt.hkd(t.income)}</div></div>
      <div class="kpi"><div class="lbl">本月總支出</div><div class="val red">${fmt.hkd(t.expense)}</div></div>
      <div class="kpi"><div class="lbl">淨結餘</div><div class="val ${t.net >= 0 ? 'green' : 'red'}">${fmt.hkd(t.net)}</div></div>`;
    const disp = S.get().displayCurrency;
    const netHKD = S.netAssetsHKD();
    const shown = App.currency.convertFromHKD(netHKD, disp);
    document.getElementById('kpiNetAssets').textContent = App.fmt.money(shown, disp);
    document.getElementById('kpiNetAssets').title = 'HKD ' + fmt.hkd(netHKD);
  }
  function renderAll() { renderLedgerSelect(); renderCurrencySelect(); renderKPIs(); }
  return { renderLedgerSelect, renderCurrencySelect, renderKPIs, renderAll };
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
      updateUserBox(st);
      if (st.signedIn) hide();
      else { show(); resetCard(); }   // 每次重新顯示門禁都重建卡片，避免殘留「處理中 / 登入成功…」狀態
    });
    const st = App.sync.status();
    updateUserBox(st);
    if (st.signedIn) hide(); else show();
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

/* ── 事件綁定與啟動 ──────────────────────────────────────── */
function bindTopbar() {
  document.getElementById('ledgerSelect').addEventListener('change', (e) => App.store.setActiveLedger(e.target.value));
  document.getElementById('curSelect').addEventListener('change', (e) => App.store.setDisplayCurrency(e.target.value));
  document.getElementById('btnFxRefresh').addEventListener('click', () => openFxModal());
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
  document.getElementById('modalClose').addEventListener('click', App.ui.closeModal);
  document.getElementById('overlay').addEventListener('click', App.ui.closeModal);

  const theme = document.getElementById('btnTheme');
  if (theme) theme.addEventListener('click', toggleTheme);

  const logout = document.getElementById('btnLogout');
  if (logout) logout.addEventListener('click', async () => {
    if (!confirm('確定要登出？登出後本機暫存會清除，重新登入同一帳號即可從雲端還原你的資料。')) return;
    await App.sync.signOut();
    toast('已登出');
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

/* ── 頂欄使用者資訊 / 登出按鈕顯示 ──────────────────────── */
function updateUserBox(st) {
  const box = document.getElementById('userBox');
  if (!box) return;
  st = st || App.sync.status();
  if (st.signedIn) {
    box.classList.remove('hidden');
    const nm = document.getElementById('userName');
    if (nm) nm.textContent = '👤 ' + (st.name || '已登入');
  } else {
    box.classList.add('hidden');
  }
}

function openSettings() {
  const g = App.config.ai, s = App.config.supabase;
  const keyNow = App.ai.getOverride() || g.apiKey;
  const sy = App.sync.status();
  const cloud = sy.signedIn ? `
    <div class="notice mb">✅ ${esc(sy.text)}</div>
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
      <input id="setKey" value="${keyNow}" /></div>
    <div class="row">
      <div class="field"><label>模型</label><input id="setModel" value="${g.model}" /></div>
      <div class="field"><label>&nbsp;</label><button class="btn" id="setTest">🔌 測試連線</button></div>
    </div>
    <div id="setTestOut" class="notice" style="display:none"></div>
    <hr style="border-color:var(--line);margin:16px 0" />
    <div class="section-title" style="font-size:1rem;margin-top:0">☁️ 雲端同步（Supabase）</div>
    ${cloud}
    <details><summary class="muted tiny">進階：Supabase 連線設定</summary>
      <div class="row mt">
        <div class="field"><label>Supabase URL</label><input id="setSbUrl" value="${s.url}" placeholder="https://xxxx.supabase.co" /></div>
        <div class="field"><label>Publishable / anon key（公開金鑰，可放前端）</label><input id="setSbKey" value="${s.anonKey}" /></div>
      </div>
    </details>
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
    body.querySelector('#setReset').addEventListener('click', () => {
      if (!confirm('確定要清空本機資料？帳本、帳戶、交易、預算、目標、群組將全部刪除且無法復原（雲端資料不受影響）。')) return;
      App.store.resetToEmpty(); App.ui.closeModal();
      App.topbar.renderAll(); App.router.render(); toast('已清空本機資料');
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

  // 登入門禁（未設定 Supabase 時自動略過，直接進入本機模式）
  App.auth.start();
  updateUserBox();

  // 開機即抓取一次即時匯率（失敗則沿用預設表，不影響其他功能）
  App.currency.fetchLive().then(r => { if (r.ok) App.topbar.renderKPIs(); });

  // 啟動雲端同步（未設定 Supabase 時自動略過）
  if (App.supabase.isConfigured()) {
    App.sync.boot().catch(e => console.warn('[sync] 啟動失敗：', e));
  }

  registerSW();
  setupInstallHint();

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

/* ── iOS「加入主畫面」提示 ──────────────────────────────── */
function setupInstallHint() {
  const hint = document.getElementById('installHint');
  if (!hint) return;
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone = (window.navigator.standalone === true) || window.matchMedia('(display-mode: standalone)').matches;
  let dismissed = false;
  try { dismissed = localStorage.getItem('hk_hideInstallHint') === '1'; } catch (e) {}
  if (isIOS && !standalone && !dismissed) {
    setTimeout(() => { if (!document.body.classList.contains('auth-locked')) hint.classList.remove('hidden'); }, 2600);
  }
  const close = document.getElementById('installHintClose');
  if (close) close.addEventListener('click', () => {
    hint.classList.add('hidden');
    try { localStorage.setItem('hk_hideInstallHint', '1'); } catch (e) {}
  });
}

document.addEventListener('DOMContentLoaded', boot);
