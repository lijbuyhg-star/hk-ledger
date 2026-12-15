/* ============================================================
 * views/groups.js — 借錢清單
 *   借貸以「普通交易」記錄，並在本頁直接新增（不跳傳統手動表單）。
 *   每筆借貸會記錄「動作」：
 *     - 借出 / 還錢 → 支出（錢由我付出）
 *     - 收回 / 借入 → 收入（錢流入我）
 *   淨額 = 借出 + 還錢 − 收回 − 借入（正值＝對方欠我，負值＝我欠對方）。
 *   本頁把所有借貸紀錄「依對象（人）」分組，頂部提供人物總覽（可新增人物、按人篩選），
 *   並保留舊群組墊支／還款紀錄。
 * ============================================================ */
window.App = window.App || {}; App.views = App.views || {};

App.views.groups = {
  title: '借錢清單',
  _filter: null,   // 目前篩選的人物名稱（null = 全部）

  // 借貸動作定義統一放在 App.data.loanActions（categories.js），
  // 讓「借錢清單」與「總覽」以完全相同的方式解讀動作標籤。

  render(root) {
    const S = App.store, fmt = App.fmt;
    const led = S.get().activeLedgerId;
    const filter = this._filter || null;
    const A = App.data.loanActions;

    // 1) 一般交易的借貸紀錄（借出款項 loan_out / 收回借出 loan_in）
    const entries = S.ledgerTransactions(led)
      .filter(t => t.categoryId === 'loan_out' || t.categoryId === 'loan_in')
      .map(t => {
        const act = App.data.loanActionOf(t);
        return {
          id: t.id, kind: 'txn', date: t.date,
          who: (t.merchant || '').trim() || '（未指定對象）',
          act: act, isIncome: t.categoryId === 'loan_in',
          amountHKD: t.amountHKD, note: t.note || '',
        };
      });

    // 2) 舊群組墊支／還款紀錄（保留舊資料，繼續顯示）
    S.groupsOf(led).forEach(g => {
      S.groupEntriesOf(g.id).forEach(e => {
        const amt = Number(e.amountHKD || 0);
        if (!amt) return;
        entries.push({
          id: e.id, kind: 'legacy', date: e.date,
          who: (g.name || '').trim() || '（未指定對象）',
          act: e.type === 'repayment' ? 'collect' : 'lend',
          isIncome: e.type === 'repayment',
          amountHKD: amt, note: e.desc || '',
        });
      });
    });

    // 依「人」分組（包含已建立但尚無紀錄的人物）
    const byWho = new Map();
    entries.forEach(r => {
      let g = byWho.get(r.who);
      if (!g) { g = { who: r.who, rows: [], lent: 0, back: 0 }; byWho.set(r.who, g); }
      g.rows.push(r);
      if (r.isIncome) g.back += r.amountHKD; else g.lent += r.amountHKD;
    });
    byWho.forEach(g => g.rows.sort((a, b) => String(b.date).localeCompare(String(a.date))));

    const names = [];
    const seen = new Set();
    S.peopleOf(led).forEach(p => { if (!seen.has(p.name)) { seen.add(p.name); names.push(p.name); } });
    byWho.forEach((_, n) => { if (!seen.has(n)) { seen.add(n); names.push(n); } });

    const groups = names.map(name => {
      const g = byWho.get(name) || { who: name, rows: [], lent: 0, back: 0 };
      g.net = g.lent - g.back;
      return g;
    });
    groups.sort((a, b) => (b.net - a.net) || a.who.localeCompare(b.who));

    const lent = groups.reduce((s, g) => s + g.lent, 0);
    const back = groups.reduce((s, g) => s + g.back, 0);
    const net = lent - back;

    const entryHtml = (r) => {
      const def = A[r.act] || A.lend;
      return `
        <div class="swipe grp-swipe" data-id="${r.id}">
          <div class="swipe-inner grp-entry ${r.isIncome ? 'repay' : 'advance'}" data-id="${r.id}">
            <div class="grp-entry-main">
              <div class="grp-entry-top">
                <span class="chip">${def.icon} ${def.label}（${r.isIncome ? '收入' : '支出'}）</span>
                <span class="grp-entry-desc">${esc(r.note || '')}${r.kind === 'legacy' ? ' <span class="badge">舊群組</span>' : ''}</span>
                <span class="grp-entry-amt ${r.isIncome ? 'pos' : 'neg'}">${r.isIncome ? '+' : '−'}${fmt.hkd(r.amountHKD)}</span>
              </div>
              <div class="grp-entry-meta"><span>${esc(r.date)}</span></div>
            </div>
            ${r.kind === 'txn' ? `<button class="grp-edit" data-id="${r.id}" title="編輯" aria-label="編輯">✏️</button>` : ''}
            <button class="grp-x" data-id="${r.id}" data-kind="${r.kind}" title="刪除" aria-label="刪除">🗑</button>
          </div>
          <button class="swipe-del grp-del" data-id="${r.id}" data-kind="${r.kind}" aria-label="刪除">刪除</button>
        </div>`;
    };

    const personCard = (g) => `
      <div class="card mb">
        <div class="flex between" style="align-items:center">
          <div class="flex" style="gap:8px;align-items:center"><span style="font-size:1.3rem">👤</span><b>${esc(g.who)}</b></div>
          <div class="tiny">淨額 <b class="${g.net > 0 ? 'pos' : 'neg'}">${fmt.hkd(g.net)}</b> <span class="muted">${g.net > 0 ? '（對方欠我）' : g.net < 0 ? '（我欠對方）' : '（已清）'}</span></div>
        </div>
        <div class="muted tiny mt" style="margin-top:2px">支出 ${fmt.hkd(g.lent)} ・ 收入 ${fmt.hkd(g.back)}</div>
        ${g.rows.length ? `<div class="grp-list mt">${g.rows.map(entryHtml).join('')}</div>` : '<div class="muted tiny mt">尚無紀錄</div>'}
      </div>`;

    const shown = filter ? groups.filter(g => g.who === filter) : groups;

    root.innerHTML = `
      <div class="section-title">💳 借錢清單</div>

      <div class="card mb">
        <div class="flex between" style="align-items:center">
          <h3 style="margin:0">👥 人物總覽 <span class="sub">${groups.length} 人</span></h3>
          <button class="btn sm" id="lnAddPerson">＋ 新增人物</button>
        </div>
        ${groups.length ? `<div class="flex wrap mt" style="gap:6px">${groups.map(g => `
          <button class="btn sm ${filter === g.who ? 'primary' : 'ghost'}" data-who="${esc(g.who)}">${esc(g.who)} · ${fmt.hkd(g.net)}</button>`).join('')}</div>`
          : '<div class="muted tiny mt">尚無人物，點「＋ 新增人物」建立對象。</div>'}
        ${filter ? `<div class="muted tiny mt">正在只看「${esc(filter)}」；<a href="#" id="lnClearFilter">顯示全部</a></div>` : ''}
      </div>

      <div class="card mb">
        <div class="grid cols-3">
          <div><div class="muted tiny">累計支出（借出/還錢）</div><div class="neg" style="font-weight:800">${fmt.hkd(lent)}</div></div>
          <div><div class="muted tiny">累計收入（收回/借入）</div><div class="pos" style="font-weight:800">${fmt.hkd(back)}</div></div>
          <div><div class="muted tiny">淨額（正＝對方欠我）</div><div class="${net > 0 ? 'pos' : 'neg'}" style="font-weight:800">${fmt.hkd(net)}</div></div>
        </div>
        <div class="muted tiny mt mb">支出：借出 / 還錢　・　收入：收回 / 借入</div>
        <div class="flex wrap" style="gap:6px">
          <button class="btn primary sm" data-act="lend">🤝 借出（支出）</button>
          <button class="btn primary sm" data-act="repay">💸 還錢（支出）</button>
          <button class="btn green sm" data-act="borrow">📥 借入（收入）</button>
          <button class="btn green sm" data-act="collect">💰 收回（收入）</button>
        </div>
      </div>

      ${shown.length ? shown.map(personCard).join('') : '<div class="card"><div class="empty-state"><div>💳</div><div>尚無借貸紀錄</div><div class="muted tiny mt">點上方按鈕即可新增第一筆</div></div></div>'}
      <div class="muted tiny mt mb">👆 每筆借貸可直接點 ✏️ 編輯、向左滑動（或桌面按 🗑）可刪除紀錄。</div>`;

    this._bind(root);
  },

  _bind(root) {
    const S = App.store;
    root.querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', () => this._openForm(b.dataset.act, root)));

    const add = root.querySelector('#lnAddPerson');
    if (add) add.addEventListener('click', () => this._openAddPerson(root));
    root.querySelectorAll('[data-who]').forEach(b => b.addEventListener('click', () => {
      this._filter = (this._filter === b.dataset.who) ? null : b.dataset.who;
      App.views.groups.render(root);
    }));
    const clr = root.querySelector('#lnClearFilter');
    if (clr) clr.addEventListener('click', (e) => { e.preventDefault(); this._filter = null; App.views.groups.render(root); });

    App.ui.bindSwipe(root);
    root.querySelectorAll('.grp-edit').forEach(b => b.addEventListener('click', (e) => {
      e.stopPropagation();
      this._openForm(null, root, b.dataset.id);   // 帶 id → 進入編輯模式
    }));
    root.querySelectorAll('.grp-del, .grp-x').forEach(b => b.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = b.dataset.id;
      const isLegacy = b.dataset.kind === 'legacy';
      const ok = await App.ui.confirm({
        title: '刪除紀錄', okText: '確定刪除', danger: true,
        message: isLegacy
          ? '刪除此筆舊群組借貸紀錄？此操作無法復原。'
          : '刪除此筆借貸紀錄（會同步移除該筆交易）？此操作無法復原。',
      });
      if (!ok) return;
      if (isLegacy) S.removeGroupEntry(id); else S.deleteTransaction(id);
      App.views.groups.render(root);
    }));
  },

  /** 新增人物（僅建立對象名單；金額留待記帳時輸入） */
  _openAddPerson(root) {
    App.ui.openModal('＋ 新增人物', `
      <div class="muted tiny mb">建立後可在記帳時直接揀選此人，金額為 0。</div>
      <div class="field"><label>名稱</label><input id="apName" placeholder="例：阿明 / 陳太" /></div>
      <div class="flex between mt">
        <button class="btn ghost" id="apCancel">取消</button>
        <button class="btn primary" id="apSave">建立</button>
      </div>`, (body) => {
      body.querySelector('#apCancel').addEventListener('click', () => App.ui.closeModal());
      const save = () => {
        const name = body.querySelector('#apName').value.trim();
        if (!name) return toast('請輸入名稱');
        if (!App.store.addPerson(name)) return toast('此人物已存在');
        toast('已新增人物');
        App.ui.closeModal();
        App.views.groups.render(root);
      };
      body.querySelector('#apSave').addEventListener('click', save);
      body.querySelector('#apName').addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
    });
  },

  /** 開啟借貸紀錄表單：editId 有值 → 編輯既有紀錄，否則為新增 */
  _openForm(action, root, editId) {
    const S = App.store, fmt = App.fmt;
    const A = App.data.loanActions;
    const led = S.get().activeLedgerId;
    const accounts = S.accountsOf(led);
    const today = fmt.date(new Date());
    const editing = editId ? S.get().transactions.find(t => t.id === editId) : null;
    let act = editing ? App.data.loanActionOf(editing) : (A[action] ? action : 'lend');

    if (!accounts.length) {
      App.ui.openModal('新增借貸紀錄', `
        <div class="notice mb">⚠️ 尚無帳戶，無法記錄借貸。請先到「🏦 帳戶與預算」新增至少一個帳戶。</div>
        <div class="flex between mt">
          <button class="btn ghost" id="lfCancel">取消</button>
          <button class="btn primary" id="lfGo">前往帳戶</button>
        </div>`, (body) => {
        body.querySelector('#lfCancel').addEventListener('click', () => App.ui.closeModal());
        body.querySelector('#lfGo').addEventListener('click', () => { App.ui.closeModal(); App.router.go('accounts'); });
      });
      return;
    }

    const people = S.peopleOf(led).map(p => p.name);
    const tabsHtml = ['lend', 'repay', 'borrow', 'collect'].map(k => {
      const d = A[k];
      return `<button type="button" class="btn sm ${k === act ? (d.isIncome ? 'green' : 'primary') : 'ghost'}" data-act="${k}">${d.icon} ${d.label}（${d.isIncome ? '收入' : '支出'}）</button>`;
    }).join('');

    App.ui.openModal(editing ? '編輯借貸紀錄' : '新增借貸紀錄', `
      <div class="field"><label>類型</label>
        <div class="flex wrap" style="gap:6px" id="lfActs">${tabsHtml}</div>
        <div class="muted tiny mt" id="lfActHint"></div>
      </div>
      <div class="row">
        <div class="field"><label>對象（誰）</label><input id="lfWho" placeholder="例：阿明 / 陳太" list="lfWhoList" /></div>
        <div class="field"><label>金額</label><input type="number" step="0.01" id="lfAmount" placeholder="0.00" /></div>
      </div>
      <datalist id="lfWhoList">${people.map(n => `<option value="${esc(n)}"></option>`).join('')}</datalist>
      <div class="row">
        <div class="field"><label>帳戶</label><select id="lfAccount">${accounts.map(a => `<option value="${a.id}">${esc(a.name)} (${a.currency})</option>`).join('')}</select></div>
        <div class="field"><label>幣別</label><select id="lfCurrency">${['HKD', 'JPY', 'USD', 'CNY'].map(c => `<option>${c}</option>`).join('')}</select></div>
        <div class="field"><label>日期</label><input id="lfDate" data-cal readonly value="${today}" /></div>
      </div>
      <div class="field"><label>備註（可選）</label><input id="lfNote" placeholder="例：幫阿明墊支飯錢" /></div>
      <div class="flex between mt">
        <button class="btn ghost" id="lfCancel">取消</button>
        <button class="btn primary" id="lfSave">${editing ? '💾 儲存' : '➕ 記錄'}</button>
      </div>`, (body) => {
      const acctSel = body.querySelector('#lfAccount');
      const curSel = body.querySelector('#lfCurrency');
      const whoInput = body.querySelector('#lfWho');
      const amtInput = body.querySelector('#lfAmount');
      const noteInput = body.querySelector('#lfNote');
      const dateInput = body.querySelector('#lfDate');
      const hint = body.querySelector('#lfActHint');
      const saveBtn = body.querySelector('#lfSave');

      // 編輯模式：以既有紀錄預填欄位
      if (editing) {
        if (editing.accountId) acctSel.value = editing.accountId;
        if (editing.currency) curSel.value = editing.currency;
        whoInput.value = editing.merchant || '';
        amtInput.value = editing.amount != null ? editing.amount : '';
        noteInput.value = editing.note || '';
        if (editing.date) dateInput.value = editing.date;
      } else if (this._filter) {
        whoInput.value = this._filter;
      }

      const syncCur = () => { const a = S.accountById(acctSel.value); if (a) curSel.value = a.currency; };
      if (!editing) syncCur();
      acctSel.addEventListener('change', syncCur);

      const paintAct = () => {
        const d = A[act];
        hint.textContent = d.desc + '（記為' + (d.isIncome ? '收入' : '支出') + '）';
        saveBtn.className = 'btn ' + (d.isIncome ? 'green' : 'primary');
        body.querySelectorAll('#lfActs [data-act]').forEach(x => {
          const k = x.dataset.act, dd = A[k];
          x.className = 'btn sm ' + (k === act ? (dd.isIncome ? 'green' : 'primary') : 'ghost');
        });
      };
      body.querySelectorAll('#lfActs [data-act]').forEach(x => x.addEventListener('click', () => { act = x.dataset.act; paintAct(); }));
      paintAct();

      body.querySelector('#lfCancel').addEventListener('click', () => App.ui.closeModal());
      saveBtn.addEventListener('click', () => {
        const who = whoInput.value.trim();
        const amount = parseFloat(amtInput.value);
        const accountId = acctSel.value;
        const currency = curSel.value || (S.accountById(accountId) || {}).currency || 'HKD';
        const d = A[act];
        if (!who) return toast('請輸入對象（誰）');
        if (!amount || amount <= 0) return toast('請輸入正確金額');
        const payload = {
          accountId, categoryId: d.isIncome ? 'loan_in' : 'loan_out', amount, currency,
          merchant: who, loanAction: act,
          date: dateInput.value || today,
          note: noteInput.value.trim(),
          type: d.isIncome ? 'income' : 'expense',
        };
        if (editing) {
          S.updateTransaction(editing.id, payload);
          toast('✅ 已更新' + d.label);
        } else {
          S.addTransaction(Object.assign({ source: '借錢清單' }, payload));
          toast('✅ 已記錄' + d.label + '（' + (d.isIncome ? '收入' : '支出') + '）');
        }
        App.ui.closeModal();
        App.views.groups.render(root);
      });
    });
  },
};

function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
