/* ============================================================
 * views/accounts.js — 帳戶管理 + 雙層預算 + 存錢目標
 * ============================================================ */
window.App = window.App || {}; App.views = App.views || {};

const GROUP_LABEL = { bank: '🏦 銀行帳戶', credit: '💳 信用卡', ewallet: '📲 電子錢包', cash: '💵 現金', foreign: '💱 外幣帳戶' };

// 香港常用機構快速帶入
const HK_PRESETS = [
  { name: '滙豐銀行', group: 'bank' }, { name: '恒生銀行', group: 'bank' },
  { name: '中銀香港', group: 'bank' }, { name: '渣打銀行', group: 'bank' },
  { name: 'Mox Bank', group: 'bank' }, { name: '眾安銀行', group: 'bank' },
  { name: '八達通', group: 'ewallet' }, { name: '支付寶香港', group: 'ewallet' },
  { name: 'WeChat Pay HK', group: 'ewallet' }, { name: 'PayMe', group: 'ewallet' },
  { name: 'Tap & Go', group: 'ewallet' }, { name: '現金', group: 'cash' },
];

App.views.accounts = {
  title: '帳戶與預算',

  render(root) {
    const S = App.store, fmt = App.fmt;
    const led = S.ledger();
    const accounts = S.accountsOf(led.id);
    const month = fmt.monthKey(new Date());
    const budget = S.budgetOf(led.id);
    const spend = S.categorySpend(led.id, month);
    const goals = S.goalsOf(led.id);
    const transfers = S.transfersOf(led.id);

    // 依分組聚合
    const groups = {};
    accounts.forEach(a => { (groups[a.group] = groups[a.group] || []).push(a); });

    const groupOrder = ['bank', 'credit', 'ewallet', 'cash', 'foreign'];
    const acctHtml = groupOrder.filter(g => groups[g]).map(g => `
      <div class="acct-group-title">${GROUP_LABEL[g] || g}</div>
      ${groups[g].map(a => accountCard(a)).join('')}`).join('');

    const totalSpent = S.monthTotals(led.id, month).expense;
    const totalBudget = budget.total || 0;
    const totalPct = totalBudget ? totalSpent / totalBudget * 100 : 0;
    const tCls = totalPct >= 100 ? 'over' : (totalPct >= 80 ? 'warn' : '');

    root.innerHTML = `
      <div class="section-title">🏦 帳戶與預算 <span class="muted tiny">（${esc(led.name)}）</span></div>

      <div class="grid cols-2">
        <div class="card">
          <div class="flex between mb"><h3 style="margin:0">帳戶總覽</h3>
            <div class="flex wrap" style="gap:6px">
              <button class="btn sm primary btnTransfer" id="btnTransfer">↔ 轉帳</button>
              <button class="btn sm ghost" id="btnRecalc">重算餘額</button>
              <button class="btn sm" id="btnAddAcct">＋ 新增帳戶</button>
            </div></div>
          ${acctHtml || '<div class="notice">尚無帳戶</div>'}
        </div>

        <div>
          <div class="card">
            <h3>🎯 月度總預算</h3>
            <div class="prog-line"><span>已用 <b>${fmt.hkd(totalSpent)}</b> / ${fmt.hkd(totalBudget)}</span><span class="amt">${fmt.pct(totalPct)}</span></div>
            <div class="progress ${tCls}"><span style="width:${Math.min(totalPct, 100)}%"></span></div>
            <div class="row mt">
              <div class="field" style="margin:0"><label>設定總預算 (HKD)</label>
                <input type="number" id="budgetTotal" value="${totalBudget}" /></div>
            </div>
          </div>

          <div class="card mt">
            <h3>📊 各分類預算 <span class="sub">達 80% 變黃、超 100% 變紅</span></h3>
            ${categoryBudgetRows(budget, spend)}
          </div>
        </div>
      </div>

      <div class="card mt">
        <div class="flex between mb"><h3 style="margin:0">🔄 帳戶轉帳紀錄</h3>
          <button class="btn sm btnTransfer" id="btnTransfer2">↔ 新增轉帳</button></div>
        <div class="muted tiny mb">帳戶之間的資金移動，<b>不計入收入／支出</b>，也不影響總淨資產。</div>
        ${transfers.length ? transfers.map(transferRow).join('') : '<div class="notice">尚無轉帳紀錄</div>'}
      </div>

      <div class="card mt">
        <div class="flex between mb"><h3 style="margin:0">🛟 存錢目標</h3>
          <button class="btn sm" id="btnAddGoal">＋ 新增目標</button></div>
        ${goals.length ? `<div class="grid cols-4">${goals.map(acctGoalCard).join('')}</div>` : '<div class="notice">尚無存錢目標</div>'}
      </div>`;

    this._bind(root);
  },

  _bind(root) {
    const S = App.store;
    // 帳戶轉帳：開啟轉帳表單；轉帳紀錄可左滑刪除（刪除時對稱沖銷兩端餘額）
    root.querySelectorAll('.btnTransfer').forEach(b => b.addEventListener('click', () => openTransferModal()));
    root.querySelectorAll('.transfer-swipe .swipe-del').forEach(btn => btn.addEventListener('click', async (e) => {
      const id = e.target.closest('[data-id]').dataset.id;
      const ok = await App.ui.confirm({
        title: '刪除轉帳', okText: '確定刪除', danger: true,
        message: '刪除後會把金額加回轉出帳戶，並從轉入帳戶扣回。',
      });
      if (!ok) return;
      S.deleteTransfer(id); toast('已刪除轉帳');
    }));
    root.querySelector('#budgetTotal').addEventListener('change', (e) => {
      S.setBudgetTotal(S.get().activeLedgerId, e.target.value); toast('已更新總預算');
    });
    root.querySelectorAll('.cat-budget').forEach(inp => inp.addEventListener('change', (e) => {
      S.setCategoryBudget(S.get().activeLedgerId, e.target.dataset.cat, e.target.value); toast('已更新分類預算');
    }));
    root.querySelectorAll('.acct-del, .acct-swipe .swipe-del').forEach(btn => btn.addEventListener('click', async (e) => {
      const id = e.target.closest('[data-id]').dataset.id;
      const a = S.accountById(id);
      if (!a) return;
      const ok = await App.ui.confirm({
        title: '刪除帳戶', okText: '確定刪除', danger: true,
        message: `確定刪除帳戶「${a.name}」？\n此操作不會刪除已入帳的交易。`,
      });
      if (!ok) return;
      S.deleteAccount(id); toast('已刪除帳戶');
    }));
    root.querySelectorAll('.acct-edit').forEach(btn => btn.addEventListener('click', (e) => {
      const id = e.target.closest('[data-id]').dataset.id;
      const a = S.accountById(id);
      const isCredit = a.group === 'credit';
      const creditFields = isCredit ? `
        <div class="row">
          <div class="field"><label>結單日（每月第幾天）</label><input type="number" min="1" max="28" id="edStmt" value="${a.stmtDay || ''}" placeholder="例：5" /></div>
          <div class="field"><label>還款日（每月第幾天）</label><input type="number" min="1" max="28" id="edDue" value="${a.dueDay || ''}" placeholder="例：25" /></div>
        </div>` : '';
      App.ui.openModal('編輯帳戶：' + a.name, `
        <div class="field"><label>帳戶名稱</label><input id="edName" value="${esc(a.name)}" placeholder="例：恒生銀行" /></div>
        <div class="row"><div class="field"><label>餘額 (${a.currency})</label><input type="number" step="0.01" id="edBal" value="${a.balance}" /></div>
        <div class="field"><label>歷史成本匯率 (1 ${a.currency} = ? HKD)</label><input type="number" step="0.0001" id="edHist" value="${a.historicalRate}" /></div></div>
        ${creditFields}
        <button class="btn primary" id="edSave">儲存</button>`, (body) => {
        body.querySelector('#edSave').addEventListener('click', () => {
          const name = body.querySelector('#edName').value.trim() || a.name;
          const patch = {
            name,
            balance: parseFloat(body.querySelector('#edBal').value) || 0,
            historicalRate: parseFloat(body.querySelector('#edHist').value) || a.historicalRate,
          };
          if (isCredit) {
            const stmt = body.querySelector('#edStmt');
            const due = body.querySelector('#edDue');
            patch.stmtDay = stmt.value ? Math.min(Math.max(parseInt(stmt.value, 10) || 0, 1), 28) : null;
            patch.dueDay = due.value ? Math.min(Math.max(parseInt(due.value, 10) || 0, 1), 28) : null;
          }
          S.updateAccount(id, patch);
          App.ui.closeModal(); toast('已更新帳戶');
        });
      });
    }));

    // 帳戶對帳：輸入實際餘額，顯示差額並可一鍵校正
    root.querySelectorAll('.acct-recon').forEach(btn => btn.addEventListener('click', (e) => {
      const id = e.target.closest('[data-id]').dataset.id;
      const a = S.accountById(id);
      App.ui.openModal('對帳：' + a.name, `
        <div class="notice mb">目前記錄餘額：<b>${App.fmt.money(a.balance, a.currency)}</b><br />
          <span class="tiny muted">輸入實際餘額後會顯示差額，確認即校正至實際值。</span></div>
        <div class="field"><label>實際餘額 (${a.currency})</label><input type="number" step="0.01" id="rcBal" value="${a.balance}" /></div>
        <div id="rcDiff" class="advice" style="display:none"></div>
        <button class="btn primary" id="rcSave">確認校正</button>`, (body) => {
        const inp = body.querySelector('#rcBal');
        const out = body.querySelector('#rcDiff');
        const showDiff = () => {
          const actual = parseFloat(inp.value);
          if (isNaN(actual)) { out.style.display = 'none'; return; }
          const diff = Math.round((actual - a.balance) * 100) / 100;
          out.style.display = 'block';
          out.className = 'advice' + (diff === 0 ? '' : ' red');
          out.textContent = diff === 0 ? '✅ 帳目相符，無需調整。' : ('差額：' + (diff > 0 ? '+' : '') + App.fmt.money(diff, a.currency));
        };
        inp.addEventListener('input', showDiff);
        showDiff();
        body.querySelector('#rcSave').addEventListener('click', () => {
          const actual = parseFloat(inp.value);
          if (isNaN(actual)) return toast('請輸入實際餘額');
          S.updateAccount(id, { balance: actual, reconciledAt: new Date().toISOString() });
          App.ui.closeModal(); toast('✅ 已完成對帳');
        });
      });
    }));

    const recalcBtn = root.querySelector('#btnRecalc');
    if (recalcBtn) recalcBtn.addEventListener('click', async () => {
      const ok = await App.ui.confirm({
        title: '重算帳戶餘額', okText: '開始重算',
        message: '將以「期初餘額 + 該帳戶所有交易淨額」重新計算餘額。\n僅修正餘額與交易不一致的情況，不會新增或刪除任何交易。',
      });
      if (!ok) return;
      const n = S.recalcBalances();
      toast(n ? ('已重算，修正了 ' + n + ' 個帳戶') : '所有帳戶餘額與交易一致，無需修正');
    });

    root.querySelector('#btnAddAcct').addEventListener('click', () => {
      const led = S.ledger();
      App.ui.openModal('新增帳戶', `
        <div class="field"><label>快速帶入（香港常用）</label>
          <div class="flex wrap" id="naQuick">${HK_PRESETS.map((p, i) => `<button type="button" class="btn sm ghost" data-i="${i}">${p.name}</button>`).join('')}</div></div>
        <div class="row"><div class="field"><label>帳戶名稱</label><input id="naName" placeholder="例：恒生銀行" /></div>
        <div class="field"><label>分組</label><select id="naGroup">${Object.keys(GROUP_LABEL).map(g => `<option value="${g}">${GROUP_LABEL[g]}</option>`).join('')}</select></div></div>
        <div class="row"><div class="field"><label>幣別</label><select id="naCur">${['HKD', 'JPY', 'USD', 'CNY'].map(c => `<option>${c}</option>`).join('')}</select></div>
        <div class="field"><label>初始餘額</label><input type="number" id="naBal" value="0" /></div></div>
        <button class="btn primary" id="naSave">建立</button>`, (body) => {
        body.querySelectorAll('#naQuick button').forEach(b => b.addEventListener('click', () => {
          const p = HK_PRESETS[+b.dataset.i];
          body.querySelector('#naName').value = p.name;
          body.querySelector('#naGroup').value = p.group;
          body.querySelector('#naQuick').querySelectorAll('button').forEach(x => x.classList.remove('primary'));
          b.classList.add('primary');
        }));
        body.querySelector('#naSave').addEventListener('click', () => {
          const name = body.querySelector('#naName').value.trim() || '新帳戶';
          const cur = body.querySelector('#naCur').value;
          S.addAccount({
            ledgerId: led.id, name, group: body.querySelector('#naGroup').value, institution: '-',
            currency: cur, balance: parseFloat(body.querySelector('#naBal').value) || 0,
            historicalRate: App.currency.rate(cur),
          });
          App.ui.closeModal(); toast('已新增帳戶');
        });
      });
    });

    root.querySelector('#btnAddGoal').addEventListener('click', () => {
      App.ui.openModal('新增存錢目標', `
        <div class="row"><div class="field"><label>目標名稱</label><input id="ngName" placeholder="例：換車" /></div>
        <div class="field"><label>圖示</label><input id="ngIcon" value="🎯" maxlength="2" /></div></div>
        <div class="row"><div class="field"><label>目標金額 (HKD)</label><input type="number" id="ngTarget" /></div>
        <div class="field"><label>已存金額 (HKD)</label><input type="number" id="ngSaved" value="0" /></div></div>
        <div class="field"><label>目標期限</label><input type="date" id="ngDeadline" /></div>
        <button class="btn primary" id="ngSave">建立</button>`, (body) => {
        body.querySelector('#ngSave').addEventListener('click', () => {
          S.addGoal({
            ledgerId: S.get().activeLedgerId, name: body.querySelector('#ngName').value.trim() || '新目標',
            icon: body.querySelector('#ngIcon').value || '🎯', target: parseFloat(body.querySelector('#ngTarget').value) || 0,
            saved: parseFloat(body.querySelector('#ngSaved').value) || 0, deadline: body.querySelector('#ngDeadline').value,
          });
          App.ui.closeModal(); toast('已新增目標');
        });
      });
    });

    root.querySelectorAll('.goal-add').forEach(btn => btn.addEventListener('click', (e) => {
      const id = e.target.dataset.id;
      const g = S.get().goals.find(x => x.id === id);
      if (!g) return;
      App.ui.openModal('增加存入金額', `
        <div class="muted tiny mb">目標「${esc(g.name)}」目前 ${App.fmt.hkd(g.saved)} / ${App.fmt.hkd(g.target)}</div>
        <div class="field"><label>增加金額 (HKD)</label><input type="number" id="gaAmt" value="500" /></div>
        <div class="flex between mt">
          <button class="btn ghost" id="gaCancel">取消</button>
          <button class="btn primary" id="gaSave">確定</button>
        </div>`, (body) => {
        body.querySelector('#gaCancel').addEventListener('click', () => App.ui.closeModal());
        const save = () => {
          const v = parseFloat(body.querySelector('#gaAmt').value) || 0;
          S.updateGoal(id, { saved: Math.min(g.saved + v, g.target * 1.5) });
          App.ui.closeModal(); toast('已更新目標進度');
        };
        body.querySelector('#gaSave').addEventListener('click', save);
        body.querySelector('#gaAmt').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') save(); });
      });
    }));

    root.querySelectorAll('.goal-del').forEach(btn => btn.addEventListener('click', async (e) => {
      const id = e.target.dataset.id;
      const g = S.get().goals.find(x => x.id === id);
      const ok = await App.ui.confirm({
        title: '刪除存錢目標', okText: '確定刪除', danger: true,
        message: `刪除存錢目標「${g ? g.name : ''}」？`,
      });
      if (!ok) return;
      S.deleteGoal(id); toast('已刪除目標');
    }));

    // 帳戶卡片左滑刪除
    App.ui.bindSwipe(root);
  },
};

// ── 帳戶卡片（含外幣匯差損益、信用卡結單 / 還款提示）────────
/** 依「每月第 day 天」計算下一次（含今天）的日期；回傳 { date, days } */
function nextMonthly(day) {
  const d = Number(day) || 0;
  if (!d) return null;
  const now = new Date(); now.setHours(0, 0, 0, 0);
  let y = now.getFullYear(), m = now.getMonth();
  let target = new Date(y, m, Math.min(d, 28));
  if (target < now) target = new Date(y, m + 1, Math.min(d, 28));
  const days = Math.round((target - now) / 86400000);
  return { date: target, days };
}

function accountCard(a) {
  const fmt = App.fmt;
  const isForeign = a.currency !== 'HKD';
  const liveRate = App.currency.rate(a.currency);
  const gain = isForeign ? a.balance * (liveRate - (a.historicalRate || liveRate)) : 0;
  const hkd = App.store.accountHKD(a);
  // 信用卡：顯示結單日 / 還款日與倒數
  const isCredit = a.group === 'credit';
  let creditLine = '';
  if (isCredit && a.dueDay) {
    const due = nextMonthly(a.dueDay);
    const stmt = a.stmtDay ? nextMonthly(a.stmtDay) : null;
    const soon = due && due.days <= 3;
    creditLine = `<div class="tiny ${soon ? 'neg' : 'muted'}">💳 還款日 ${fmt.date(due.date)}（${due.days === 0 ? '今天' : '剩 ' + due.days + ' 天'}）${stmt ? ' · 結單日 ' + a.stmtDay + ' 號' : ''}</div>`;
  }
  return `<div class="swipe acct-swipe" data-id="${a.id}">
    <button class="swipe-del" data-id="${a.id}" aria-label="刪除">刪除</button>
    <div class="swipe-inner acct">
      <div>
        <div class="name">${esc(a.name)} <span class="badge cur">${a.currency}</span></div>
        <div class="meta">${esc(a.institution || '')} · ${isForeign ? ('歷史率 ' + a.historicalRate + ' → 即時 ' + liveRate.toFixed(4)) : '港元帳戶'}</div>
        ${isForeign ? `<div class="tiny ${gain >= 0 ? 'pos' : 'neg'}">匯差損益：${gain >= 0 ? '+' : ''}${fmt.hkd(gain)}</div>` : ''}
        ${creditLine}
      </div>
      <div style="text-align:right">
        <div class="${a.balance < 0 ? 'neg' : ''}" style="font-weight:800">${fmt.money(a.balance, a.currency)}</div>
        ${isForeign ? `<div class="tiny muted">≈ ${fmt.hkd(hkd)}</div>` : ''}
        <div class="acct-actions">
          <button class="btn sm acct-recon">對帳</button>
          <button class="btn sm acct-edit">編輯</button>
          <button class="btn sm ghost red acct-del">刪除</button>
        </div>
      </div>
    </div>
  </div>`;
}

// ── 帳戶轉帳 ─────────────────────────────────────────────
/** 單筆轉帳列（可左滑刪除）*/
function transferRow(tr) {
  const fmt = App.fmt, S = App.store;
  const from = S.accountById(tr.fromAccountId);
  const to = S.accountById(tr.toAccountId);
  const isForeign = (tr.currency || 'HKD') !== 'HKD';
  return `<div class="swipe transfer-swipe" data-id="${tr.id}">
    <button class="swipe-del" data-id="${tr.id}" aria-label="刪除">刪除</button>
    <div class="swipe-inner acct">
      <div>
        <div class="name">${esc(from ? from.name : '已刪除帳戶')} <span class="muted">→</span> ${esc(to ? to.name : '已刪除帳戶')}</div>
        <div class="meta">${esc(tr.date || '')}${tr.note ? ' · ' + esc(tr.note) : ''}</div>
      </div>
      <div style="text-align:right">
        <div style="font-weight:800">${fmt.money(tr.amount, tr.currency || 'HKD')}</div>
        ${isForeign ? `<div class="tiny muted">≈ ${fmt.hkd(tr.amountHKD)}</div>` : ''}
      </div>
    </div>
  </div>`;
}

/** 開啟「帳戶轉帳」表單：於兩個帳戶之間移動資金（不計入收入／支出）*/
function openTransferModal() {
  const S = App.store;
  const accounts = S.accountsOf(S.get().activeLedgerId);
  if (accounts.length < 2) return toast('轉帳需要最少兩個帳戶，請先新增');
  const opts = (sel) => accounts.map(a => `<option value="${a.id}" ${a.id === sel ? 'selected' : ''}>${esc(a.name)} (${a.currency} · ${App.fmt.hkd(S.accountHKD(a))})</option>`).join('');
  App.ui.openModal('↔ 帳戶轉帳', `
    <div class="notice mb">在兩個帳戶之間移動資金，<b>不計入收入／支出</b>，總淨資產不變。跨幣別時以即時匯率折算。</div>
    <div class="row">
      <div class="field"><label>轉出帳戶</label><select id="trFrom">${opts(accounts[0].id)}</select></div>
      <div class="field"><label>轉入帳戶</label><select id="trTo">${opts(accounts[1].id)}</select></div>
    </div>
    <div class="row">
      <div class="field"><label>金額</label><input type="number" step="0.01" id="trAmount" placeholder="0.00" /></div>
      <div class="field"><label>幣別</label><select id="trCurrency">${['HKD', 'JPY', 'USD', 'CNY'].map(c => `<option>${c}</option>`).join('')}</select></div>
      <div class="field"><label>日期</label><input id="trDate" data-cal readonly value="${App.fmt.date(new Date())}" placeholder="點擊選擇日期" /></div>
    </div>
    <div class="field"><label>備註</label><input id="trNote" placeholder="（可選）" /></div>
    <button class="btn primary" id="trSave">確認轉帳</button>`, (body) => {
    const fromSel = body.querySelector('#trFrom');
    const toSel = body.querySelector('#trTo');
    const curSel = body.querySelector('#trCurrency');
    // 依轉出帳戶幣別預設轉帳幣別；同一帳戶被兩端選中時自動避開
    const syncFrom = () => {
      const a = S.accountById(fromSel.value);
      if (a) curSel.value = a.currency;
      if (toSel.value === fromSel.value) {
        const other = accounts.find(x => x.id !== fromSel.value);
        if (other) toSel.value = other.id;
      }
    };
    fromSel.addEventListener('change', syncFrom);
    syncFrom();
    body.querySelector('#trSave').addEventListener('click', () => {
      const fromAccountId = fromSel.value;
      const toAccountId = toSel.value;
      const amount = parseFloat(body.querySelector('#trAmount').value);
      if (fromAccountId === toAccountId) return toast('轉出與轉入帳戶不可相同');
      if (!amount || amount <= 0) return toast('請輸入有效金額');
      S.addTransfer({
        fromAccountId, toAccountId, amount,
        currency: curSel.value,
        date: body.querySelector('#trDate').value || App.fmt.date(new Date()),
        note: body.querySelector('#trNote').value.trim(),
      });
      App.ui.closeModal(); toast('✅ 已完成轉帳');
    });
  });
}

function categoryBudgetRows(budget, spend) {
  const fmt = App.fmt;
  const rows = App.data.categories.filter(c => c.type === 'expense').map(c => {
    const b = (budget.categories && budget.categories[c.id]) || 0;
    const s = spend[c.id] || 0;
    const pct = b ? s / b * 100 : (s > 0 ? 999 : 0);
    const cls = pct >= 100 ? 'over' : (pct >= 80 ? 'warn' : '');
    const advice = pct >= 100 ? `<div class="advice red">超支 ${fmt.hkd(s - b)}，建議暫停此類支出。</div>`
      : (pct >= 80 ? `<div class="advice">接近上限，剩 ${fmt.hkd(b - s)}。</div>` : '');
    const remain = b ? `　剩 <b class="${s > b ? 'neg' : ''}">${fmt.hkd(Math.max(b - s, 0))}</b>` : '';
    return `<div class="mb">
      <div class="prog-line"><span>${esc(c.icon)} ${esc(c.name)}</span>
        <span class="amt">${fmt.hkd(s)} / <input type="number" class="cat-budget" data-cat="${c.id}" value="${b}" style="width:90px;display:inline-block;padding:2px 6px" /> · ${b ? fmt.pct(pct) : '—'}${remain}</span></div>
      <div class="progress ${cls}"><span style="width:${Math.min(pct, 100)}%"></span></div>${advice}
    </div>`;
  }).join('');
  return rows;
}

function acctGoalCard(g) {
  const fmt = App.fmt;
  const pct = g.target ? g.saved / g.target * 100 : 0;
  const cls = pct >= 100 ? '' : (pct >= 80 ? 'warn' : '');
  return `<div class="card" style="background:var(--bg-2)">
    <div class="flex between"><b>${esc(g.icon)} ${esc(g.name)}</b><span class="muted tiny">${g.deadline || ''}</span></div>
    <div class="stat-big mt" style="font-size:1.25rem">${fmt.hkd(g.saved)}</div>
    <div class="muted tiny">目標 ${fmt.hkd(g.target)} · 達成 ${fmt.pct(pct)}</div>
    <div class="progress ${cls} mt"><span style="width:${Math.min(pct, 100)}%"></span></div>
    <div class="flex between mt">
      <button class="btn sm goal-add" data-id="${g.id}">＋ 存入</button>
      <button class="btn sm ghost red goal-del" data-id="${g.id}">刪除</button>
    </div>
  </div>`;
}

function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
