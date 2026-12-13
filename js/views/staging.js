/* ============================================================
 * views/staging.js — 核心防呆：待手動驗證區（Staging Queue）
 * 所有 AI / CSV / 收據產生的帳務必須在此人工核對並確認才入帳。
 * ============================================================ */
window.App = window.App || {}; App.views = App.views || {};

// 目前勾選的待驗證項目（跨重繪保留）
let selected = new Set();

App.views.staging = {
  title: '待驗證區',

  render(root) {
    const S = App.store, fmt = App.fmt;
    document.body.classList.remove('has-pickbar');   // 重置（多選列固定時才重新加上）
    const items = S.stagingOf(S.get().activeLedgerId);

    // 清掉已不存在的已選項
    const ids = new Set(items.map(i => i.id));
    selected.forEach(id => { if (!ids.has(id)) selected.delete(id); });

    if (!items.length) {
      selected.clear();
      root.innerHTML = `
        <div class="section-title">⏳ 待手動驗證區</div>
        <div class="card">
          <div class="empty-state">
            <div>🎉</div>
            <div style="font-weight:700">目前沒有待審核項目</div>
            <div class="tiny muted mt">AI 記帳、CSV 匯入或收據辨識產生的帳務，會先送到這裡等你核對</div>
          </div>
        </div>`;
      return;
    }

    const hi = items.filter(i => i.confidence === 'high').length;
    const totalHKD = items.reduce((s, i) => s + (i.amountHKD || 0), 0);

    root.innerHTML = `
      <div class="section-title">⏳ 待手動驗證區 <span class="muted tiny">（AI / CSV / 收據 產生的帳務須經此人工核對，確認後才扣除帳戶餘額並寫入正式交易）</span></div>

      <div class="stg-sum">
        <div class="stg-stat"><b>${items.length}</b><span>待審核</span></div>
        <div class="stg-stat"><b class="pos">${hi}</b><span>高信心</span></div>
        <div class="stg-stat"><b style="color:var(--yellow)">${items.length - hi}</b><span>低信心</span></div>
        <div class="stg-stat"><b>${fmt.hkd(totalHKD)}</b><span>待入帳金額</span></div>
      </div>

      <div class="flex between wrap mb">
        <span class="muted tiny">點卡片內的欄位即可修改；勾選後按「已選」列一次入帳。</span>
        <button class="btn sm ghost" id="stgAll">全選</button>
      </div>

      <div class="stg-float hidden" id="stgFloat">
        <span class="tiny" id="stgPicked">已選 0 筆</span>
        <button class="btn green" id="stgPost">✓ 確認入帳</button>
        <button class="btn ghost red" id="stgDel">刪除</button>
      </div>

      <div class="stg-list" id="stgList">${items.map(card).join('')}</div>`;

    // 還原勾選狀態
    root.querySelectorAll('.stg-chk').forEach(c => { c.checked = selected.has(c.dataset.id); });
    this._bind(root);
    syncFloat(root);
  },

  _bind(root) {
    const S = App.store;

    const all = root.querySelector('#stgAll');
    if (all) all.addEventListener('click', () => {
      const chks = root.querySelectorAll('.stg-chk');
      const turnOn = selected.size < chks.length;
      chks.forEach(c => { c.checked = turnOn; if (turnOn) selected.add(c.dataset.id); else selected.delete(c.dataset.id); });
      syncFloat(root);
    });

    const list = root.querySelector('#stgList');
    if (!list) return;

    // 勾選 / 欄位修改（事件委派）
    list.addEventListener('change', (e) => {
      const chk = e.target.closest('.stg-chk');
      if (chk) {
        if (chk.checked) selected.add(chk.dataset.id); else selected.delete(chk.dataset.id);
        syncFloat(root);
        return;
      }
      const f = e.target.dataset.field; if (!f) return;
      const cardEl = e.target.closest('.stg-card'); if (!cardEl) return;
      const val = e.target.value;
      S.updateStaging(cardEl.dataset.id, { [f]: (f === 'amount') ? (parseFloat(val) || 0) : val });
      toast('已更新欄位，尚未入帳');
    });

    // 單筆確認 / 刪除（事件委派）
    list.addEventListener('click', async (e) => {
      const cardEl = e.target.closest('.stg-card'); if (!cardEl) return;
      const id = cardEl.dataset.id;
      if (e.target.closest('.stg-post-one')) {
        const it = S.get().staging.find(s => s.id === id);
        if (!it) return;
        if (!it.accountId) return toast('請先為此筆選擇「扣款帳戶」再入帳');
        const ok = await App.ui.confirm({
          title: '確認入帳', okText: '確認入帳',
          message: '確定將此筆入帳？\n確認後會扣除對應帳戶餘額，並寫入正式交易。',
        });
        if (!ok) return;
        cardEl.classList.add('flash-ok');
        animateOut(cardEl, () => { S.postStaging(id); selected.delete(id); toast('✅ 已單筆入帳'); });
      } else if (e.target.closest('.stg-del-one')) {
        const ok = await App.ui.confirm({
          title: '刪除待驗證項目', okText: '確定刪除', danger: true,
          message: '確定刪除此筆待驗證項目？此操作無法復原。',
        });
        if (!ok) return;
        animateOut(cardEl, () => { S.removeStaging(id); selected.delete(id); toast('已刪除 1 筆'); });
      }
    });

    // 浮動操作列
    const bPost = root.querySelector('#stgPost');
    const bDel = root.querySelector('#stgDel');
    if (bPost) bPost.addEventListener('click', async () => {
      const ids = Array.from(selected);
      if (!ids.length) return toast('請先勾選要入帳的項目');
      const missing = ids.filter(id => { const it = S.get().staging.find(s => s.id === id); return !it || !it.accountId; }).length;
      if (missing) return toast('有 ' + missing + ' 筆尚未選擇「扣款帳戶」，請先補上再入帳');
      const ok = await App.ui.confirm({
        title: '確認入帳', okText: '確認入帳',
        message: `確認將 ${ids.length} 筆項目入帳？\n將扣除對應帳戶餘額並寫入正式交易。`,
      });
      if (!ok) return;
      S.postAllStaging(ids);
      selected.clear();
      toast('✅ 已入帳 ' + ids.length + ' 筆');
    });
    if (bDel) bDel.addEventListener('click', async () => {
      const ids = Array.from(selected);
      if (!ids.length) return toast('請先勾選要刪除的項目');
      const ok = await App.ui.confirm({
        title: '刪除待驗證項目', okText: '確定刪除', danger: true,
        message: `確定刪除已選的 ${ids.length} 筆待驗證項目？此操作無法復原。`,
      });
      if (!ok) return;
      ids.forEach(id => S.removeStaging(id));
      selected.clear();
      toast('已刪除 ' + ids.length + ' 筆');
    });
  },
};

/* ── 浮動列狀態同步 ─────────────────────────────────────── */
function syncFloat(root) {
  const bar = root.querySelector('#stgFloat');
  if (!bar) return;
  if (selected.size) {
    bar.classList.remove('hidden');
    bar.querySelector('#stgPicked').textContent = '已選 ' + selected.size + ' 筆';
    document.body.classList.add('has-pickbar');       // 固定列顯示時隱藏 FAB
  } else {
    bar.classList.add('hidden');
    document.body.classList.remove('has-pickbar');
  }
  const all = root.querySelector('#stgAll');
  if (all) {
    const n = root.querySelectorAll('.stg-chk').length;
    all.textContent = (n && selected.size >= n) ? '取消全選' : '全選';
  }
}

function animateOut(el, done) {
  el.classList.add('removing');
  setTimeout(done, 200);
}

/* ── 單張待驗證卡片 ─────────────────────────────────────── */
function card(it) {
  const fmt = App.fmt, S = App.store;
  const cats = App.data.listFor('expense').concat(App.data.listFor('income')).map(c =>
    `<option value="${c.id}" ${c.id === it.categoryId ? 'selected' : ''}>${esc(c.icon)} ${c.parentId ? '↳ ' : ''}${esc(c.name)}</option>`).join('');
  const accts = allAccountOptions(S.get().accounts, it.accountId);

  const list = (App.currency && App.currency.list) ? App.currency.list().slice() : ['HKD', 'JPY', 'USD', 'CNY'];
  if (list.indexOf(it.currency) < 0) list.unshift(it.currency);
  const cur = list.map(c => `<option value="${c}" ${c === it.currency ? 'selected' : ''}>${c}</option>`).join('');

  const hi = it.confidence === 'high';
  const cat = App.data.getCategory(it.categoryId) || { icon: '🏷️', name: '未分類' };
  return `<div class="stg-card ${hi ? '' : 'low'}" data-id="${it.id}">
    <div class="stg-head">
      <label class="stg-pick"><input type="checkbox" class="stg-chk" data-id="${it.id}" aria-label="選取項目" /></label>
      <span class="stg-cat" title="分類：${esc(cat.name)}">${esc(cat.icon)}</span>
      <input class="stg-merchant inline-edit" data-field="merchant" value="${esc(it.merchant)}" placeholder="商戶名稱" />
      <span class="badge ${hi ? 'high' : 'low'}">${hi ? '高信心' : '低信心'}</span>
    </div>
    <div class="stg-meta">
      <span class="badge src">${esc(it.source)}</span>
      <input type="text" readonly data-cal class="stg-date inline-edit" data-field="date" value="${it.date}" aria-label="日期" />
    </div>
    ${it.explain ? `<div class="stg-explain">🤖 ${esc(it.explain)}</div>` : ''}
    <div class="stg-body">
      <div class="stg-amt">
        <div class="stg-input">
          <input type="number" step="0.01" class="inline-edit" data-field="amount" value="${it.amount}" aria-label="金額" />
          <select class="inline-edit" data-field="currency" aria-label="幣別">${cur}</select>
        </div>
        <div class="hkd-cell">≈ <b>${fmt.hkd(it.amountHKD)}</b></div>
      </div>
      <div class="stg-sel">
        <label><span>分類</span><select class="inline-edit" data-field="categoryId">${cats}</select></label>
        <label><span>扣款帳戶</span><select class="inline-edit" data-field="accountId">${accts}</select></label>
      </div>
    </div>
    <div class="stg-actions">
      <button class="btn sm green stg-post-one">✓ 確認入帳</button>
      <button class="btn sm ghost red stg-del-one">刪除</button>
    </div>
  </div>`;
}

function allAccountOptions(accounts, selectedId) {
  if (!accounts.length) return '<option value="">（尚無帳戶，請先到「帳戶與預算」新增）</option>';
  const placeholder = `<option value="" ${selectedId ? '' : 'selected'} disabled>請選擇扣款帳戶</option>`;
  return placeholder + accounts.map(a =>
    `<option value="${a.id}" ${a.id === selectedId ? 'selected' : ''}>${esc(a.name)} (${a.currency})</option>`).join('');
}

function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
