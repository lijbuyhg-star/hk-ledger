/* ============================================================
 * views/input.js — 記帳輸入面板
 * A) AI 一句話記帳（一律使用 NVIDIA AI，附雲端解釋）→ 自動送入待驗證區
 * B) 相片辨識（NVIDIA VL 視覺）→ 自動送入待驗證區
 * C) 傳統手動表單 → 直接入帳
 * ============================================================ */
window.App = window.App || {}; App.views = App.views || {};

App.views.input = {
  title: '記帳輸入',
  _tab: 'ai',
  _photo: null,          // { dataUrl, base64, mime }（已壓縮）

  /** 供右下角 FAB 呼叫：直接開啟「傳統手動表單」分頁 */
  openManualEntry() {
    this._tab = 'manual';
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
          <button data-tab="ai" class="${t === 'ai' ? 'active' : ''}">A · AI 一句話記帳</button>
          <button data-tab="photo" class="${t === 'photo' ? 'active' : ''}">B · 相片辨識記帳</button>
          <button data-tab="manual" class="${t === 'manual' ? 'active' : ''}">C · 傳統手動表單</button>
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

    // ── A：AI 一句話（一律 NVIDIA AI，附解釋，完成後自動入待驗證區）──
    root.querySelectorAll('.ex-chip').forEach(btn => btn.addEventListener('click', () => {
      root.querySelector('#aiText').value = btn.dataset.ex;
    }));
    root.querySelector('#aiParse').addEventListener('click', async () => {
      const text = root.querySelector('#aiText').value.trim();
      if (!text) return toast('請先輸入一句話');
      const out = root.querySelector('#aiPreview');
      out.innerHTML = '<div class="notice">🤖 AI 正在解析並產生解釋…</div>';
      const parsed = await App.ai.parseTransaction(text, { accounts: accounts(), defaultCurrency: 'HKD' });
      out.innerHTML = explainCard(parsed);
      S.addStaging(Object.assign({}, parsed));           // 送入待驗證區（不直接入帳）
      toast('✅ ' + (parsed.explain || '已解析，請到待驗證區確認'));
      App.router.updateNav();
      App.router.go('staging');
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
        toast('✅ ' + (parsed.explain || '已辨識，請到待驗證區確認'));
        App.router.updateNav();
        App.router.go('staging');
      } catch (e) {
        out.innerHTML = `<div class="notice">❌ 辨識失敗：${esc(e.message)}</div>`;
      }
    });

    // ── C：手動表單（直接入帳）──
    root.querySelector('#mDate').value = App.fmt.date(new Date());
    root.querySelector('#mAccount').innerHTML = acctOptions(accounts());
    root.querySelector('#mCategory').innerHTML = catOptions();
    root.querySelector('#mSubmit').addEventListener('click', () => {
      const accountId = root.querySelector('#mAccount').value;
      const categoryId = root.querySelector('#mCategory').value;
      const amount = parseFloat(root.querySelector('#mAmount').value);
      if (!accounts().length) return toast('請先到「帳戶與預算」新增一個帳戶');
      if (!amount) return toast('請輸入金額');
      const currency = root.querySelector('#mCurrency').value || (S.accountById(accountId) || {}).currency || 'HKD';
      const lender = root.querySelector('#mLender').value.trim();
      const type = App.data.getCategory(categoryId).type;
      S.addTransaction({
        accountId, categoryId, amount, currency,
        merchant: root.querySelector('#mMerchant').value.trim() || (type === 'income' ? '收入' : '手動支出'),
        date: root.querySelector('#mDate').value || App.fmt.date(new Date()),
        note: (root.querySelector('#mNote').value.trim() + (lender ? ' ｜對象：' + lender : '')).trim(),
        type, source: '手動表單',
      });
      toast('✅ 已直接入帳');
      root.querySelector('#mAmount').value = '';
      root.querySelector('#mMerchant').value = '';
      root.querySelector('#mNote').value = '';
      root.querySelector('#mLender').value = '';
    });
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
      <div><div class="muted tiny">分類</div><div>${c.icon} ${esc(c.name)}</div></div>
      <div><div class="muted tiny">日期</div><div>${esc(p.date)}</div></div>
      <div><div class="muted tiny">原幣金額</div><div>${fmt.money(p.amount, p.currency)}</div></div>
      <div><div class="muted tiny">HKD 折算</div><div><b>${fmt.hkd(p.amountHKD)}</b></div></div>
      <div><div class="muted tiny">扣款帳戶</div><div>${acct ? esc(acct.name) : '—'}</div></div>
    </div>
    ${p.splits ? `<div class="mt"><div class="muted tiny">拆帳</div>${p.splits.map(s => `<span class="chip">${esc(s.name)} ${fmt.hkd(s.share)}</span>`).join(' ')}</div>` : ''}
  </div>`;
}

function tabAi() {
  const examples = [
    '昨晚和阿明、小美吃譚仔三哥用了 185 港幣，我先用八達通代墊，三人平分',
    '今天在唐吉訶德買手信 8600 日元 用日圓錢包',
    '剛才搭的士由中環返屋企 128 蚊 用 PayMe',
    '上星期五同陳太夾份買咗個雪櫃 3200 蚊 一人一半',
    '11 月 20 號惠康買餸 245.6 港幣 八達通',
  ];
  return `<div class="field">
      <label>用自然語言描述這筆帳（交由 AI 解析並附解釋）</label>
      <textarea id="aiText" rows="3" placeholder="例：昨晚和阿明、小美吃譚仔三哥用了 185 港幣，我先用八達通代墊，三人平分"></textarea>
    </div>
    <div class="flex wrap mb">${examples.map(e => `<button class="btn sm ex-chip" data-ex="${esc(e)}">${esc(e.slice(0, 18))}…</button>`).join('')}</div>
    <div class="flex wrap">
      <button class="btn primary" id="aiParse">🧠 用 AI 解析並送入待驗證區</button>
      <span class="muted tiny">解析完成後會附上雲端解釋並自動前往待驗證區，不會直接扣款。</span>
    </div>
    <div id="aiPreview" class="mt"></div>`;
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
      <div class="field"><label>分類</label><select id="mCategory"></select></div></div>
    <div class="row"><div class="field"><label>金額</label><input type="number" step="0.01" id="mAmount" placeholder="0.00" /></div>
      <div class="field"><label>幣別</label><select id="mCurrency">${['HKD', 'JPY', 'USD', 'CNY'].map(c => `<option>${c}</option>`).join('')}</select></div></div>
    <div class="row"><div class="field"><label>借出 / 借入對象（可選）</label><input id="mLender" placeholder="例：阿明 / 陳太" /></div>
      <div class="field"><label>備註</label><input id="mNote" placeholder="（可選）" /></div></div>
    <button class="btn green" id="mSubmit">➕ 直接入帳</button>`;
}

function acctOptions(accounts) {
  if (!accounts.length) return '<option value="">（尚無帳戶，請先新增）</option>';
  return accounts.map(a => `<option value="${a.id}">${esc(a.name)} (${a.currency} · ${App.fmt.hkd(App.store.accountHKD(a))})</option>`).join('');
}
function catOptions() {
  const exp = App.data.categories.filter(c => c.type === 'expense');
  const inc = App.data.categories.filter(c => c.type === 'income');
  return `<optgroup label="支出">${exp.map(c => `<option value="${c.id}">${c.icon} ${c.name}</option>`).join('')}</optgroup>` +
    `<optgroup label="收入">${inc.map(c => `<option value="${c.id}">${c.icon} ${c.name}</option>`).join('')}</optgroup>`;
}
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
