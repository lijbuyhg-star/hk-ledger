/* ============================================================
 * views/input.js — 記帳輸入面板
 * A) AI 一句話記帳（一律使用 NVIDIA AI，附雲端解釋）→ 每筆給五個按鈕（支出／收入／借出／借入／收回），由使用者一鍵歸類入帳
 * B) 相片辨識（NVIDIA VL 視覺）→ 自動送入待驗證區
 * C) 傳統手動表單 → 直接入帳
 * ============================================================ */
window.App = window.App || {}; App.views = App.views || {};

App.views.input = {
  title: '記帳輸入',
  _tab: 'ai',
  _photo: null,          // { dataUrl, base64, mime }（已壓縮）
  _parsed: [],           // AI 一句話解析結果：[{ item, added }]（added = 已加入的動作，未加入為 null）

  /** 供右下角 FAB 呼叫：直接開啟「傳統手動表單」分頁，可指定預選分類 */
  openManualEntry(catId) {
    this._tab = 'manual';
    this._preferCat = catId || null;
    App.router.go('input');
  },

  render(root) {
    const t = this._tab || 'ai';
    const noAcct = !App.store.accountsOf(App.store.get().activeLedgerId).length;
    root.innerHTML = `
      <div class="section-title">✍️ 記帳輸入面板</div>
      ${noAcct ? `<div class="notice mb">⚠️ 目前尚無帳戶。記帳前建議先到「<a href="#" id="goAcct">🏦 帳戶與預算</a>」新增最少一個帳戶，AI 才能自動對應扣款帳戶。</div>` : ''}
      <div class="card">
        <div class="tabs" id="inTabs">
          <button data-tab="ai" class="${t === 'ai' ? 'active' : ''}">AI 一句話記帳</button>
          <button data-tab="photo" class="${t === 'photo' ? 'active' : ''}">相片辨識記帳</button>
          <button data-tab="manual" class="${t === 'manual' ? 'active' : ''}">傳統手動表單</button>
        </div>
        <div id="tabAi" class="${t === 'ai' ? '' : 'hidden'}">${tabAi()}</div>
        <div id="tabPhoto" class="${t === 'photo' ? '' : 'hidden'}">${tabPhoto()}</div>
        <div id="tabManual" class="${t === 'manual' ? '' : 'hidden'}">${tabManual()}</div>
      </div>`;

    this._bind(root);
  },

  _bind(root) {
    const self = this;
    const S = App.store;
    const accounts = () => S.accountsOf(S.get().activeLedgerId);

    const ga = root.querySelector('#goAcct');
    if (ga) ga.addEventListener('click', (e) => { e.preventDefault(); App.router.go('accounts'); });

    root.querySelectorAll('#inTabs button').forEach(b => b.addEventListener('click', () => {
      self._tab = b.dataset.tab;
      root.querySelectorAll('#inTabs button').forEach(x => x.classList.remove('active'));
      b.classList.add('active');
      ['ai', 'photo', 'manual'].forEach(t => root.querySelector('#tab' + cap(t)).classList.add('hidden'));
      root.querySelector('#tab' + cap(b.dataset.tab)).classList.remove('hidden');
    }));

    // ── A：AI 一句話（一律 NVIDIA AI，附解釋）→ 每筆五個按鈕由使用者歸類入帳 ──
    root.querySelector('#aiParse').addEventListener('click', async () => {
      const text = root.querySelector('#aiText').value.trim();
      if (!text) return toast('請先輸入一句話');
      const out = root.querySelector('#aiPreview');
      out.innerHTML = '<div class="notice">🤖 AI 正在解析並產生解釋…</div>';
      try {
        const parsedList = await App.ai.parseTransaction(text, { accounts: accounts(), defaultCurrency: 'HKD', text });
        const list = Array.isArray(parsedList) ? parsedList : [parsedList];
        self._parsed = list.map(p => ({ item: p, added: null }));
        out.innerHTML = renderParsedCards();
        toast('✅ 已解析 ' + list.length + ' 筆，請選擇加入方式');
      } catch (e) {
        // 全部靠 AI：失敗只報錯誤代碼，不產生任何記錄
        const code = (e && e.code) || 'AI_009';
        out.innerHTML = `<div class="notice">❌ AI 無法解析（${esc(code)}）：${esc(App.ai.errText(code))}<br><span class="muted tiny">未產生任何記錄，請稍後重試，或改用「傳統手動表單」。</span></div>`;
      }
    });

    // 解析結果卡片：五個按鈕（支出／收入／借出／借入／收回）→ 直接入帳；清除則清空結果
    const preview = root.querySelector('#aiPreview');
    if (preview) preview.addEventListener('click', (e) => {
      if (e.target.closest('#aiClear')) { self._parsed = []; preview.innerHTML = ''; return; }
      const btn = e.target.closest('button[data-act]');
      if (btn) self._commitParsed(Number(btn.dataset.idx), btn.dataset.act);
    });

    // ── B：相片辨識（NVIDIA VL 視覺；失敗時自動改用 OCR 抽字再送 AI）──
    const file = root.querySelector('#photoFile');
    file.addEventListener('change', async (e) => {
      const f = e.target.files[0]; if (!f) return;
      const prev = root.querySelector('#photoPrev');
      prev.innerHTML = '<div class="notice">🖼 正在壓縮相片…</div>';
      try {
        self._photo = await compressImage(f, 1400, 0.85);
        prev.innerHTML = `<img src="${self._photo.dataUrl}" alt="收據預覽" />`;
      } catch (err) {
        prev.innerHTML = `<div class="notice">❌ 相片處理失敗：${esc(err.message)}</div>`;
      }
    });
    root.querySelector('#photoParse').addEventListener('click', async () => {
      if (!self._photo) return toast('請先選擇或拍攝一張收據相片');
      const out = root.querySelector('#photoPreview');
      out.innerHTML = '<div class="notice">🤖 AI 正在辨識相片內容…</div>';
      try {
        const parsed = await App.ai.parseReceiptImage(self._photo.base64, self._photo.mime, { accounts: accounts() });
        out.innerHTML = explainCard(parsed, '相片辨識結果');
        S.addStaging(Object.assign({}, parsed));
        toast('✅ ' + (parsed.explain || '已辨識，已存入待驗證區'));
        App.router.updateNav();
      } catch (e) {
        out.innerHTML = `<div class="notice">❌ 辨識失敗：${esc(e.message)}</div>`;
      }
    });

    // ── C：手動表單（直接入帳）──
    root.querySelector('#mDate').value = App.fmt.date(new Date());
    root.querySelector('#mAccount').innerHTML = acctOptions(accounts());
    renderCatPicker(root);
    root.querySelector('#mSubmit').addEventListener('click', () => {
      const accountId = root.querySelector('#mAccount').value;
      const categoryId = root.querySelector('#mCategory').value;
      const amount = parseFloat(root.querySelector('#mAmount').value);
      if (!accounts().length) return toast('請先到「帳戶與預算」新增一個帳戶');
      if (!amount) return toast('請輸入金額');
      const currency = root.querySelector('#mCurrency').value || (S.accountById(accountId) || {}).currency || 'HKD';
      const lender = root.querySelector('#mLender').value.trim();
      const type = App.data.getCategory(categoryId).type;
      const isLoan = categoryId === 'loan_out' || categoryId === 'loan_in';
      const merchantField = root.querySelector('#mMerchant').value.trim();
      // 借貸分類：以「借出/借入對象」作為商戶（人物），使「借錢清單」能依人對應
      const merchant = (isLoan && lender) ? lender : (merchantField || (type === 'income' ? '收入' : '手動支出'));
      S.addTransaction({
        accountId, categoryId, amount, currency,
        merchant,
        date: root.querySelector('#mDate').value || App.fmt.date(new Date()),
        note: root.querySelector('#mNote').value.trim(),
        type, source: '手動表單',
      });
      toast('✅ 已直接入帳');
      root.querySelector('#mAmount').value = '';
      root.querySelector('#mMerchant').value = '';
      root.querySelector('#mNote').value = '';
      root.querySelector('#mLender').value = '';
    });
  },

  /** 把某筆解析結果依使用者選擇（expense/income/lend/borrow/collect）直接入帳 */
  _commitParsed(idx, act) {
    const S = App.store;
    const entry = (this._parsed || [])[idx];
    if (!entry || entry.added) return;
    const p = entry.item;
    const acct = p.accountId ? S.accountById(p.accountId) : null;
    if (!acct) return toast('請先到「帳戶與預算」新增一個帳戶，才能入帳');
    const base = {
      accountId: p.accountId,
      amount: p.amount,
      currency: p.currency || 'HKD',
      date: p.date || App.fmt.date(new Date()),
      source: 'AI 一句話',
    };
    let tx;
    if (act === 'lend' || act === 'borrow' || act === 'collect') {
      const isIncome = act !== 'lend';
      tx = Object.assign(base, {
        categoryId: isIncome ? 'loan_in' : 'loan_out',
        type: isIncome ? 'income' : 'expense',
        merchant: p.person || p.merchant || '（未指定對象）',
        // 借出：AI 若判為「我還錢給對方(repay)」則沿用 repay，否則記為 lend
        loanAction: act === 'lend' ? (itemDirection(p) === 'repay' ? 'repay' : 'lend') : act,
        note: p.note || ({ lend: '借出', borrow: '借入', collect: '收回' }[act]),
      });
    } else if (act === 'income') {
      // 收入：採用 AI 分類；若 AI 給的是借貸或支出分類，退回「其他收入」
      const cat = App.data.getCategory(p.categoryId);
      const catId = (cat && cat.type === 'income' && cat.id !== 'loan_in') ? cat.id : 'other_income';
      tx = Object.assign(base, { categoryId: catId, type: 'income', merchant: p.merchant || p.person || '收入', note: p.note || '' });
    } else {
      // 支出：採用 AI 分類；若 AI 給的是借貸分類，退回「其他支出」
      const cat = App.data.getCategory(p.categoryId);
      const catId = (cat && cat.type === 'expense' && cat.id !== 'loan_out') ? cat.id : 'other_expense';
      tx = Object.assign(base, { categoryId: catId, type: 'expense', merchant: p.merchant || '支出', note: p.note || '' });
    }
    S.addTransaction(tx);
    entry.added = act;
    toast('✅ 已加入' + (ACT_LABEL[act] || '') + '：' + App.fmt.money(tx.amount, tx.currency));
    const preview = document.querySelector('#aiPreview');
    if (preview) preview.innerHTML = renderParsedCards();
  },
};

function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

/** 前端壓縮相片（縮到最長邊 maxDim、JPEG 品質 quality），避免過大導致上傳／辨識失敗 */
function compressImage(file, maxDim, quality) {
  return new Promise((resolve, reject) => {
    const rd = new FileReader();
    rd.onload = () => {
      const img = new Image();
      img.onload = () => {
        let w = img.naturalWidth, h = img.naturalHeight;
        const scale = Math.min(1, maxDim / Math.max(w, h));
        w = Math.max(1, Math.round(w * scale));
        h = Math.max(1, Math.round(h * scale));
        const cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        cv.getContext('2d').drawImage(img, 0, 0, w, h);
        const mime = 'image/jpeg';
        const dataUrl = cv.toDataURL(mime, quality);
        resolve({ dataUrl, mime, base64: dataUrl.split(',')[1] || '' });
      };
      img.onerror = () => reject(new Error('圖片載入失敗'));
      img.src = rd.result;
    };
    rd.onerror = () => reject(new Error('讀取檔案失敗'));
    rd.readAsDataURL(file);
  });
}

function explainCard(p, title) {
  const fmt = App.fmt;
  const c = App.data.getCategory(p.categoryId) || { icon: '❓', name: p.categoryId || '未分類' };
  const acct = App.store.accountById(p.accountId);
  return `<div class="card" style="background:var(--bg-2)">
    <div class="flex between"><b>${title || 'AI 解析結果'}</b>
      <span class="badge ${p.confidence === 'high' ? 'high' : 'low'}">${p.confidence === 'high' ? '高信心' : '低信心'}</span></div>
    ${p.explain ? `<div class="notice mt">🤖 ${esc(p.explain)}</div>` : ''}
    <div class="grid cols-3 mt">
      <div><div class="muted tiny">商戶</div><div>${esc(p.merchant)}</div></div>
      <div><div class="muted tiny">分類</div><div>${c.icon} ${esc(App.data.displayName(p.categoryId))}</div></div>
      <div><div class="muted tiny">日期</div><div>${esc(p.date)}</div></div>
      <div><div class="muted tiny">原幣金額</div><div>${fmt.money(p.amount, p.currency)}</div></div>
      <div><div class="muted tiny">HKD 折算</div><div><b>${fmt.hkd(p.amountHKD)}</b></div></div>
      <div><div class="muted tiny">扣款帳戶</div><div>${acct ? esc(acct.name) : '—'}</div></div>
    </div>
    ${p.splits ? `<div class="mt"><div class="muted tiny">拆帳</div>${p.splits.map(s => `<span class="chip">${esc(s.name)} ${fmt.hkd(s.share)}</span>`).join(' ')}</div>` : ''}
  </div>`;
}

function tabAi() {
  return `<div class="field">
      <label>用自然語言描述這筆帳（交由 AI 解析並產生解釋）</label>
      <textarea id="aiText" rows="3" placeholder="例：我今日食元氣壽司幫住畀22蚊，跟住晏晝小明又還咗11蚊畀我"></textarea>
    </div>
    <div class="flex wrap">
      <button class="btn primary" id="aiParse">🧠 用 AI 解析</button>
      <span class="muted tiny">解析後每筆會給你五個按鈕（支出／收入／借出／借入／收回），由你決定加入哪一種，不會自動入帳。</span>
    </div>
    <div id="aiPreview" class="mt">${renderParsedCards()}</div>`;
}

/* ── AI 解析結果卡片：每筆五個按鈕（支出／收入／借出／借入／收回）────────── */
const DIR_LABEL = {
  expense: '我的消費（支出）',
  income: '我的收入（收錢）',
  lend: '我借出／代墊（支出）',
  repay: '我還錢給對方（支出）',
  borrow: '我向對方借錢（收入）',
  collect: '收回借款（收入）',
};
const ACT_LABEL = { expense: '我的支出', income: '收入', lend: '借出', borrow: '借入', collect: '收回' };

/** 解析結果的款項性質：優先取 AI 的 direction，缺失時由分類推斷 */
function itemDirection(p) {
  const d = String((p && p.direction) || '').toLowerCase();
  if (DIR_LABEL[d]) return d;
  if (p.categoryId === 'loan_out') return 'lend';
  if (p.categoryId === 'loan_in') return 'collect';
  const cat = App.data.getCategory(p && p.categoryId);
  if (cat && cat.type === 'income') return 'income';
  return 'expense';
}
/** 依性質推薦的按鈕（五個按鈕之一），用於高亮 */
function recommendedAct(p) {
  const d = itemDirection(p);
  if (d === 'lend' || d === 'repay') return 'lend';
  if (d === 'borrow') return 'borrow';
  if (d === 'collect') return 'collect';
  if (d === 'income') return 'income';
  return 'expense';
}

/** 渲染全部解析卡片（供 tabAi 與入帳後更新使用）*/
function renderParsedCards() {
  const parsed = (App.views.input && App.views.input._parsed) || [];
  if (!parsed.length) return '';
  return `<div class="card" style="background:var(--bg-2)">
    <div class="flex between" style="align-items:center">
      <b>🧠 AI 解析結果（${parsed.length} 筆）</b>
      <button class="btn sm ghost" id="aiClear">🗑 清除</button>
    </div>
    <div class="muted tiny mt">請核對每筆金額，再點按鈕把它加入對應記錄；不會自動入帳。</div>
    ${parsed.map((e, i) => parsedItemCard(e, i)).join('')}
  </div>`;
}

function parsedItemCard(entry, i) {
  const fmt = App.fmt;
  const p = entry.item;
  const cat = App.data.getCategory(p.categoryId);
  const dir = itemDirection(p);
  const rec = recommendedAct(p);
  const acct = App.store.accountById(p.accountId);
  const ACTS = [
    { key: 'expense', label: '支出', icon: '💸' },
    { key: 'income', label: '收入', icon: '💵' },
    { key: 'lend', label: '借出', icon: '🤝' },
    { key: 'borrow', label: '借入', icon: '📥' },
    { key: 'collect', label: '收回', icon: '💰' },
  ];
  return `<div class="card mt" style="background:var(--bg)">
    <div class="flex between">
      <b>第 ${i + 1} 筆｜${esc(p.merchant || p.person || '（未指定）')} ${fmt.money(p.amount, p.currency)}</b>
      <span class="badge ${p.confidence === 'high' ? 'high' : 'low'}">${p.confidence === 'high' ? '高信心' : '低信心'}</span>
    </div>
    ${p.explain ? `<div class="notice mt">🤖 ${esc(p.explain)}</div>` : ''}
    <div class="grid cols-3 mt">
      <div><div class="muted tiny">對象 / 商戶</div><div>${esc(p.person || p.merchant || '—')}</div></div>
      <div><div class="muted tiny">款項性質</div><div>${DIR_LABEL[dir]}</div></div>
      <div><div class="muted tiny">AI 建議分類</div><div>${cat ? cat.icon + ' ' + esc(App.data.displayName(p.categoryId)) : '—'}</div></div>
      <div><div class="muted tiny">HKD 折算</div><div><b>${fmt.hkd(p.amountHKD)}</b></div></div>
      <div><div class="muted tiny">日期</div><div>${esc(p.date)}</div></div>
      <div><div class="muted tiny">扣款帳戶</div><div>${acct ? esc(acct.name) : '—'}</div></div>
    </div>
    ${entry.added
      ? `<div class="notice mt">✅ 已加入：${ACT_LABEL[entry.added]}</div>`
      : `<div class="flex wrap mt">${ACTS.map(a => `<button class="btn sm ${a.key === rec ? 'primary' : 'ghost'}" data-idx="${i}" data-act="${a.key}">${a.icon} 加入${a.label}</button>`).join('')}</div>`}
  </div>`;
}

function tabPhoto() {
  return `<div class="field">
      <label>上載或拍攝收據 / 發票相片（交由 AI 視覺辨識）</label>
      <label class="btn" style="cursor:pointer;display:inline-block">📷 選擇相片<input type="file" id="photoFile" accept="image/*" class="hidden" /></label>
    </div>
    <div id="photoPrev" class="photo-prev"></div>
    <div class="flex wrap mt">
      <button class="btn primary" id="photoParse">🖼 用 AI 辨識並送入待驗證區</button>
      <span class="muted tiny">辨識結果同樣先進入待驗證區，人工核對後才入帳。</span>
    </div>
    <div id="photoPreview" class="mt"></div>`;
}

function tabManual() {
  return `
    <div class="notice mb">此表單為「手動直接入帳」，確認無誤後立即扣除帳戶餘額。若想先核對，請改用 A 或 B 分頁。</div>
    <div class="row"><div class="field"><label>日期（點擊由日曆選擇）</label><input id="mDate" data-cal readonly placeholder="點擊選擇日期" /></div>
      <div class="field"><label>商戶 / 說明</label><input id="mMerchant" placeholder="例：大家樂" /></div></div>
    <div class="row"><div class="field"><label>帳戶</label><select id="mAccount"></select></div>
      <div class="field"><label>金額</label><input type="number" step="0.01" id="mAmount" placeholder="0.00" /></div>
      <div class="field"><label>幣別</label><select id="mCurrency">${['HKD', 'JPY', 'USD', 'CNY'].map(c => `<option>${c}</option>`).join('')}</select></div></div>
    <div class="field"><div class="flex between" style="align-items:center">
        <label style="margin:0">分類（點選圖示）</label>
        <button type="button" class="btn sm ghost" id="mCatManage">🏷️ 管理分類</button>
      </div>
      <div class="cat-picker">
        <div class="cat-tabs" id="mCatTabs">
          <button type="button" data-ct="expense" class="active">💸 支出</button>
          <button type="button" data-ct="income">💰 收入</button>
        </div>
        <div class="cat-grid" id="mCatGrid"></div>
      </div>
      <input type="hidden" id="mCategory" />
    </div>
    <div class="row"><div class="field hidden" id="mLenderWrap"><label>借出 / 借入對象 <span class="muted tiny">（僅借貸分類適用）</span></label><input id="mLender" placeholder="例：阿明 / 陳太" /></div>
      <div class="field"><label>備註</label><input id="mNote" placeholder="（可選）" /></div></div>
    <button class="btn green" id="mSubmit">➕ 直接入帳</button>`;
}

/** 視覺化分類選擇器：支出 / 收入切換，點擊圖示選分類（寫入隱藏欄位 #mCategory）
 *  支援自訂分類與兩層子分類（子分類以「↳」前置顯示）。*/
function renderCatPicker(root) {
  const tabs = root.querySelector('#mCatTabs');
  const grid = root.querySelector('#mCatGrid');
  const hidden = root.querySelector('#mCategory');
  if (!tabs || !grid || !hidden) return;

  const manageBtn = root.querySelector('#mCatManage');
  if (manageBtn) manageBtn.addEventListener('click', () => App.ui.openCategoryManager());

  // 「借出 / 借入對象」欄位只在使用借貸分類時顯示
  const loanIds = { loan_out: 1, loan_in: 1 };
  const lenderWrap = root.querySelector('#mLenderWrap');
  const lenderInput = root.querySelector('#mLender');
  const select = (chip) => {
    grid.querySelectorAll('.cat-chip').forEach(x => x.classList.toggle('active', x === chip));
    hidden.value = chip.dataset.id;
    const isLoan = !!loanIds[chip.dataset.id];
    if (lenderWrap) lenderWrap.classList.toggle('hidden', !isLoan);
    if (!isLoan && lenderInput) lenderInput.value = '';
  };
  const draw = (type) => {
    const list = App.data.listFor ? App.data.listFor(type) : App.data.categories.filter(c => c.type === type);
    grid.innerHTML = list.map(c => {
      const isChild = !!c.parentId;
      return `<button type="button" class="cat-chip${isChild ? ' sub' : ''}${c.custom ? ' custom' : ''}" data-id="${c.id}" style="--c:${c.color}"><span class="ci">${esc(c.icon)}</span><span class="cn">${isChild ? '↳ ' : ''}${esc(c.name)}</span></button>`;
    }).join('');
  };
  const setType = (type) => {
    tabs.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.ct === type));
    draw(type);
    const first = grid.querySelector('.cat-chip');
    if (first) select(first);
  };

  grid.addEventListener('click', (e) => { const chip = e.target.closest('.cat-chip'); if (chip) select(chip); });
  tabs.querySelectorAll('button').forEach(b => b.addEventListener('click', () => setType(b.dataset.ct)));
  setType('expense');

  // 若有指定預選分類（例如由其他頁面帶入），自動切到該分類
  const prefer = App.views.input && App.views.input._preferCat;
  if (prefer) {
    App.views.input._preferCat = null;
    const c = App.data.categoryMap[prefer];
    if (c) {
      setType(c.type);
      const chip = grid.querySelector('.cat-chip[data-id="' + prefer + '"]');
      if (chip) select(chip);
    }
  }
}

function acctOptions(accounts) {
  if (!accounts.length) return '<option value="">（尚無帳戶，請先新增）</option>';
  return accounts.map(a => `<option value="${a.id}">${esc(a.name)} (${a.currency} · ${App.fmt.hkd(App.store.accountHKD(a))})</option>`).join('');
}
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
