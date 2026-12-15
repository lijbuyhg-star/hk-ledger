/* ============================================================
 * views/dashboard.js — 總覽：摘要快照、存錢目標進度、花費摘要、分類排行、近期動態
 *   ※ 只保留總覽獨有內容；月度預算 / 存錢目標（僅以快照／進度顯示）、
 *     帳戶餘額、群組應收應付等完整卡片已移至各自分頁，避免重複。
 * ============================================================ */
window.App = window.App || {}; App.views = App.views || {};

// 快照卡「換算幣別」選擇（跨重繪保留）
let snapFx = { net: 'HKD' };
try { snapFx = Object.assign(snapFx, JSON.parse(localStorage.getItem('hk_snapFx') || '{}')); } catch (e) {}

App.views.dashboard = {
  title: '總覽',

  render(root) {
    const S = App.store, fmt = App.fmt;
    const led = S.ledger();
    const month = fmt.monthKey(new Date());
    const totals = S.monthTotals(led.id, month);
    const budget = S.budgetOf(led.id);
    const goals = S.goalsOf(led.id);
    const staging = S.stagingOf(led.id);
    const txs = S.ledgerTransactions(led.id);

    // 全新空白帳本 → 顯示引導
    if (!S.accountsOf(led.id).length && !txs.length && !staging.length) {
      root.innerHTML = `
        <div class="section-title">👋 歡迎使用 HK Ledger</div>
        <div class="card" style="text-align:center;padding:38px 20px">
          <div style="font-size:2.4rem">💰</div>
          <h3 style="justify-content:center;font-size:1.15rem">你的帳本還是空的，3 步開始記帳</h3>
          <div class="grid cols-3" style="max-width:820px;margin:16px auto 0">
            <div class="card" style="background:var(--bg-2)"><div style="font-size:1.5rem">🏦</div><b>1. 建立帳戶</b><div class="muted tiny mt">銀行 / 信用卡 / 八達通 / 現金，設定幣別與初始餘額。</div></div>
            <div class="card" style="background:var(--bg-2)"><div style="font-size:1.5rem">✍️</div><b>2. 開始記帳</b><div class="muted tiny mt">AI 一句話、匯入 CSV 或手動表單輸入。</div></div>
            <div class="card" style="background:var(--bg-2)"><div style="font-size:1.5rem">📈</div><b>3. 看分析</b><div class="muted tiny mt">預算、趨勢、AI 預測與財務助手。</div></div>
          </div>
          <div class="flex" style="justify-content:center;margin-top:22px">
            <button class="btn primary" id="emptyAddAcct">🏦 新增帳戶</button>
            <button class="btn" id="emptyGoInput">✍️ 立即記帳</button>
          </div>
          <div class="notice" style="max-width:600px;margin:20px auto 0">💡 右上角有一個 <b>⚙️</b> 可開啟設定（填入 NVIDIA AI 金鑰、連接 Supabase、登出，或清空所有資料）。</div>
        </div>`;
      root.querySelector('#emptyAddAcct').addEventListener('click', () => App.router.go('accounts'));
      root.querySelector('#emptyGoInput').addEventListener('click', () => App.router.go('input'));
      return;
    }

    // ── 月度總預算 進度 ──
    const totalSpent = totals.expense;
    const totalBudget = budget.total || 0;
    const totalPct = totalBudget ? (totalSpent / totalBudget * 100) : 0;
    const accounts = S.accountsOf(led.id);

    let html = '<div class="dash">';

    // ── 預算 / 信用卡還款 警示橫幅 ──
    const alerts = [];
    if (totalBudget && totalPct >= 100) {
      alerts.push(`🚨 本月已超支 <b>${fmt.hkd(totalSpent - totalBudget)}</b>，建議立即緊縮非必要開支。`);
    } else if (totalBudget && totalPct >= 80) {
      alerts.push(`⚠️ 本月預算已用 <b>${fmt.pct(totalPct)}</b>，僅剩 <b>${fmt.hkd(Math.max(totalBudget - totalSpent, 0))}</b>。`);
    }
    accounts.forEach(a => {
      if (a.group === 'credit' && a.dueDay) {
        const due = nextMonthly(a.dueDay);
        if (due && due.days <= 3) {
          alerts.push(`💳 「${esc(a.name)}」還款日 ${fmt.date(due.date)}（${due.days === 0 ? '今天' : '剩 ' + due.days + ' 天'}），應繳約 <b>${fmt.money(Math.max(-a.balance, 0), a.currency)}</b>。`);
        }
      }
    });
    if (alerts.length) {
      html += `<div class="dash-alert">${alerts.map(a => `<div>${a}</div>`).join('')}</div>`;
    }

    // ── 頂部快照：本月結餘 / 月度預算（百分比）──
    html += `<div class="grid cols-2 dash-snap mb">
      ${snapCardFx('本月結餘', totals.net, totals.net >= 0 ? 'green' : 'red', 'net')}
      ${snapCard('月度預算', totalBudget ? fmt.pct(totalPct) + ' 已用' : '未設定', totalPct >= 100 ? 'red' : (totalPct >= 80 ? 'yellow' : 'green'))}
    </div>`;

    // ── 各存錢目標進度（取代舊的單一百分比快照）──
    html += `<div class="card mb">
      <div class="flex between wrap mb">
        <h3 style="margin:0">🎯 存錢目標進度 <span class="sub">${goals.length} 個目標</span></h3>
        <button class="btn sm ghost" id="dashGoals">管理目標 →</button>
      </div>
      ${goals.length
        ? `<div class="grid cols-3">${goals.map(goalProgCard).join('')}</div>`
        : '<div class="notice">尚未設定存錢目標；點右上角「管理目標」新增。</div>'}
    </div>`;
    html += `<div class="muted tiny mb" style="margin-top:-8px">月度預算的詳細設定，請到「🏦 帳戶與預算」分頁。</div>`;

    // ── 花費摘要 + 支出分類排行 ──
    const catSpend = S.categorySpend(led.id, month);
    const topCats = Object.entries(catSpend).sort((a, b) => b[1] - a[1]).slice(0, 5);
    const catTotal = topCats.reduce((s, x) => s + x[1], 0);
    const prevMK = fmt.monthKey(new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1));
    const prevExpense = S.monthTotals(led.id, prevMK).expense;
    const mom = prevExpense ? (totalSpent - prevExpense) / prevExpense * 100 : null;
    const dayN = Math.max(new Date().getDate(), 1);
    const expCount = txs.filter(t => t.type === 'expense' && fmt.monthKey(new Date(t.date)) === month).length;
    const momBadge = mom == null ? '<span class="muted tiny">上月無資料可比對</span>'
      : `<span class="tiny ${mom > 0 ? 'neg' : 'pos'}">${mom > 0 ? '▲' : '▼'} 較上月${mom > 0 ? '增加' : '減少'} ${Math.abs(mom).toFixed(0)}%</span>`;
    html += `<div class="grid cols-2 mb">
      <div class="card">
        <h3>🧮 本月花費摘要 <span class="sub">${month}</span></h3>
        <div class="flex wrap">
          ${quickStat('總支出', fmt.hkd(totalSpent))}
          ${quickStat('日均支出', fmt.hkd(totalSpent / dayN))}
          ${quickStat('支出筆數', expCount + ' 筆')}
        </div>
        <div class="mt">${momBadge}</div>
      </div>
      <div class="card">
        <h3>📊 支出分類排名 <span class="sub">前 ${topCats.length} 名</span></h3>
        ${topCats.length ? topCats.map(([cid, v]) => {
          const c = App.data.getCategory(cid);
          const p = catTotal ? v / catTotal * 100 : 0;
          return `<div class="mb">
            <div class="prog-line"><span>${esc(c.icon)} ${esc(App.data.displayName(cid))}</span><span class="amt">${fmt.hkd(v)} · ${fmt.pct(p)}</span></div>
            <div class="progress"><span style="width:${p}%"></span></div>
          </div>`;
        }).join('') : '<div class="notice">本月尚無支出</div>'}
      </div>
    </div>`;

    // ── 近期動態（交易 + 群組墊支 / 還款 統一顯示）──
    const items = [];
    txs.forEach(t => items.push({ date: t.date, kind: 'txn', t: t }));
    S.groupsOf(led.id).forEach(g => {
      S.groupEntriesOf(g.id).forEach(e => {
        items.push({ date: e.date, kind: e.type === 'repayment' ? 'repay' : 'advance', g: g, e: e });
      });
    });
    items.sort((a, b) => String(b.date).localeCompare(String(a.date)));
    const recentItems = items.slice(0, 8);

    const actHtml = recentItems.map(it => {
      if (it.kind === 'txn') {
        const t = it.t;
        const c = App.data.getCategory(t.categoryId);
        // 借貸紀錄：與「借錢清單」一致，顯示動作標籤（借出/還錢/借入/收回），
        // 而非分類名（借出款項/收回借出），避免兩處顯示不一致。
        const la = App.data.isLoanCat(t.categoryId) ? App.data.loanActions[App.data.loanActionOf(t)] : null;
        const chip = la
          ? `<span class="chip">${esc(la.icon)} ${esc(la.label)}</span>`
          : `<span class="chip">${esc(c.icon)} ${esc(App.data.displayName(t.categoryId))}</span>`;
        return `<div class="txn swipe" data-id="${t.id}">
          <button class="swipe-del" data-id="${t.id}" aria-label="刪除">刪除</button>
          <div class="swipe-inner">
            <div class="txn-main">
              <div class="txn-top">
                <span class="txn-merchant">${esc(t.merchant)}</span>
                <span class="txn-amt ${t.type === 'income' ? 'pos' : ''}">${t.type === 'income' ? '+' : '-'}${fmt.hkd(t.amountHKD)}</span>
              </div>
              <div class="txn-meta">
                ${chip}
                <span class="muted tiny">${fmt.dateCn(t.date)}</span>
              </div>
            </div>
            <button class="txn-edit" data-id="${t.id}" aria-label="編輯" title="編輯">✏️</button>
            <button class="txn-x" data-id="${t.id}" aria-label="刪除" title="刪除">🗑</button>
          </div>
        </div>`;
      }
      const e = it.e, g = it.g, isRepay = it.kind === 'repay';
      const nameOf = (id) => (g.members.find(m => m.id === id) || { name: id }).name;
      const meta = isRepay
        ? `${esc(nameOf(e.from))} 還給 ${esc(nameOf(e.to))}`
        : `${esc(nameOf(e.payer))} 先付`;
      return `<div class="dash-act">
        <div class="flex between">
          <b>${isRepay ? '💵 還款' : '🧾 墊支'}${e.desc ? ' · ' + esc(e.desc) : ''}</b>
          <span style="font-weight:800">${fmt.hkd(e.amountHKD)}</span>
        </div>
        <div class="muted tiny">👥 ${esc(g.name)} · ${meta} · ${fmt.dateCn(e.date)}</div>
      </div>`;
    }).join('') || '<div class="empty-state"><div>🧾</div><div>尚無記錄，點右下角「＋」開始記帳</div></div>';

    html += `<div class="card dash-recent">
      <div class="flex between mb"><h3 style="margin:0">🕒 近期動態 <span class="sub">交易 · 群組墊支 · 還款</span></h3>
        <button class="btn sm" id="dashMore">查看全部 →</button></div>
      <div class="muted tiny mb">📱 每筆交易可直接點 ✏️ 編輯、🗑 刪除（亦可向左滑動刪除）；群組墊支 / 還款可在「💳 借錢清單」查看。</div>
      <div class="txn-list" id="dashRecent">${actHtml}</div>
    </div>`;

    html += '</div>';
    root.innerHTML = html;

    // ── 綁定：前往其他分頁 ──
    const more = root.querySelector('#dashMore');
    if (more) more.addEventListener('click', () => {
      App.views.reports._tab = 'list';   // 確保「查看全部」進入交易明細，而非上次停留的分頁
      App.router.go('reports');
    });
    const goalsLink = root.querySelector('#dashGoals');
    if (goalsLink) goalsLink.addEventListener('click', () => App.router.go('accounts'));

    // 快照卡幣別換算
    root.querySelectorAll('.snap-cur').forEach(sel => sel.addEventListener('change', () => {
      snapFx[sel.dataset.fk] = sel.value;
      try { localStorage.setItem('hk_snapFx', JSON.stringify(snapFx)); } catch (e) {}
      App.views.dashboard.render(root);
    }));

    // 左滑刪除（近期交易的交易類）
    App.ui.bindSwipe(root);
    const recentList = root.querySelector('#dashRecent');
    if (recentList) recentList.addEventListener('click', async (e) => {
      const editBtn = e.target.closest('.txn-edit');
      if (editBtn) { App.ui.openTxEditor(editBtn.dataset.id); return; }
      const btn = e.target.closest('.swipe-del, .txn-x'); if (!btn) return;
      const t = S.get().transactions.find(x => x.id === btn.dataset.id);
      const ok = await App.ui.confirm({
        title: '刪除交易', okText: '確定刪除', danger: true,
        message: `刪除此交易？\n${t ? t.date + '　' + t.merchant + '　' + fmt.hkd(t.amountHKD) : ''}\n（不會自動回補帳戶餘額）`,
      });
      if (!ok) return;
      S.deleteTransaction(btn.dataset.id);
      toast('已刪除 1 筆');
    });
  },
};

// ── 小工具（nextMonthly 由 accounts.js 提供）───────────────
function snapCard(lbl, val, tone) {
  const color = tone === 'red' ? 'var(--red)' : tone === 'green' ? 'var(--green)'
    : tone === 'yellow' ? 'var(--yellow)' : 'var(--accent)';
  return `<div class="card" style="padding:12px"><div class="muted tiny">${lbl}</div>
    <div style="font-size:1.25rem;font-weight:800;color:${color}">${val}</div></div>`;
}
/** 快照卡（附小幣別切換器）：主數字固定為 HKD，另列顯示折算金額 */
function snapCardFx(lbl, hkdVal, tone, key) {
  const fmt = App.fmt, C = App.currency;
  const color = tone === 'red' ? 'var(--red)' : tone === 'green' ? 'var(--green)'
    : tone === 'yellow' ? 'var(--yellow)' : 'var(--accent)';
  const cur = snapFx[key] || 'HKD';
  const conv = cur !== 'HKD' ? `<div class="snap-conv">≈ ${fmt.money(C.convertFromHKD(hkdVal, cur), cur)}</div>` : '';
  return `<div class="card" style="padding:12px">
    <div class="flex between" style="align-items:center;gap:6px">
      <div class="muted tiny">${lbl}</div>
      <select class="snap-cur" data-fk="${key}" aria-label="換算幣別">${C.list().map(c => `<option value="${c}" ${c === cur ? 'selected' : ''}>${c}</option>`).join('')}</select>
    </div>
    <div style="font-size:1.25rem;font-weight:800;color:${color}">${fmt.hkd(hkdVal)}</div>
    ${conv}
  </div>`;
}
function quickStat(lbl, val) {
  return `<span class="chip">${lbl}：<b>${val}</b></span>`;
}
/** 單一存錢目標的進度卡（總覽用）*/
function goalProgCard(g) {
  const fmt = App.fmt;
  const pct = g.target ? g.saved / g.target * 100 : 0;
  const cls = pct >= 100 ? '' : (pct >= 80 ? 'warn' : '');
  return `<div class="card" style="background:var(--bg-2)">
    <div class="flex between"><b>${esc(g.icon || '🎯')} ${esc(g.name)}</b>${g.deadline ? `<span class="muted tiny">${esc(g.deadline)}</span>` : ''}</div>
    <div class="mt" style="font-weight:800">${fmt.hkd(g.saved)} <span class="muted tiny">/ ${fmt.hkd(g.target)}</span></div>
    <div class="muted tiny">達成 ${fmt.pct(pct)}</div>
    <div class="progress ${cls} mt"><span style="width:${Math.min(pct, 100)}%"></span></div>
  </div>`;
}
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
