/* ============================================================
 * views/dashboard.js — 總覽：預算進度、存錢目標、近期動態
 * ============================================================ */
window.App = window.App || {}; App.views = App.views || {};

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
    const recent = S.ledgerTransactions(led.id).slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6);

    // 全新空白帳本 → 顯示引導
    if (!S.accountsOf(led.id).length && !recent.length && !staging.length) {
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
          <div class="notice" style="max-width:600px;margin:20px auto 0">💡 左下角有一個很淡的 <b>⚙</b> 可開啟設定（填入 NVIDIA AI 金鑰、連接 Supabase，或清空所有資料）。</div>
        </div>`;
      root.querySelector('#emptyAddAcct').addEventListener('click', () => App.router.go('accounts'));
      root.querySelector('#emptyGoInput').addEventListener('click', () => App.router.go('input'));
      return;
    }

    // ── 月度總預算 ──
    const totalSpent = totals.expense;
    const totalBudget = budget.total || 0;
    const totalPct = totalBudget ? (totalSpent / totalBudget * 100) : 0;
    const cls = totalPct >= 100 ? 'over' : (totalPct >= 80 ? 'warn' : '');

    const accounts = S.accountsOf(led.id);
    const ledgerNetHKD = accounts.reduce((s, a) => s + S.accountHKD(a), 0);
    const goalsSaved = goals.reduce((a, g) => a + (g.saved || 0), 0);
    const goalsTarget = goals.reduce((a, g) => a + (g.target || 0), 0);
    const goalsPct = goalsTarget ? (goalsSaved / goalsTarget * 100) : 0;

    let html = '<div class="dash">';

    // 頂部四格快照：本月結餘 / 帳戶餘額 / 月度預算 / 存錢目標（行動版維持 2 欄、緊湊）
    html += `<div class="grid cols-4 dash-snap mb">
      ${snapCard('本月結餘', fmt.hkd(totals.net), totals.net >= 0 ? 'green' : 'red')}
      ${snapCard('帳戶總餘額 (HKD)', fmt.hkd(ledgerNetHKD), 'accent')}
      ${snapCard('月度預算', totalBudget ? fmt.pct(totalPct) + ' 已用' : '未設定', totalPct >= 100 ? 'red' : (totalPct >= 80 ? 'yellow' : 'green'))}
      ${snapCard('存錢目標', goalsTarget ? fmt.pct(goalsPct) + ' 達成' : '未設定', 'accent')}
    </div>`;

    // 重要資訊：月度預算 + 帳戶餘額
    html += `<div class="grid cols-2 mb">
      <div class="card">
        <h3>🎯 月度總預算 <span class="sub">${led.name} · ${month}</span></h3>
        <div class="prog-line">
          <span>已用 <b>${fmt.hkd(totalSpent)}</b> / ${fmt.hkd(totalBudget)}</span>
          <span class="amt">${fmt.pct(totalPct)}</span>
        </div>
        <div class="progress ${cls}"><span style="width:${Math.min(totalPct, 100)}%"></span></div>
        <div class="flex mt wrap">
          ${quickStat('剩餘可用', fmt.hkd(Math.max(totalBudget - totalSpent, 0)))}
          ${quickStat('日均支出', fmt.hkd(totalSpent / Math.max(new Date().getDate(), 1)))}
          ${quickStat('預估月底', fmt.hkd(totalSpent / Math.max(new Date().getDate(), 1) * 30))}
        </div>
        ${adviceFor(totalPct)}
      </div>

      <div class="card">
        <h3>🏦 帳戶餘額 <span class="sub">${accounts.length} 個帳戶</span></h3>
        ${accounts.length ? accounts.map(acctRow).join('')
          : '<div class="notice">此帳本尚無帳戶，可到「🏦 帳戶與預算」新增。</div>'}
        <div class="prog-line mt" style="border-top:1px solid var(--line);padding-top:10px">
          <span>總餘額（折港幣）</span><span class="amt"><b>${fmt.hkd(ledgerNetHKD)}</b></span>
        </div>
      </div>
    </div>`;

    // 存錢目標（全部顯示，縮小但保持美觀）
    html += `<div class="card mb">
      <h3>🛟 存錢目標 <span class="sub">${goals.length} 個</span></h3>
      ${goals.length ? `<div class="grid cols-3 dash-goals">${goals.map(goalMini).join('')}</div>`
        : '<div class="notice">此帳本尚無存錢目標，可到「🏦 帳戶與預算」新增。</div>'}
    </div>`;

    // 群組應收 / 應付淨額（另列顯示，不計入帳戶餘額與收支）
    const gnet = S.groupNetOf(led.id);
    if (gnet.receivable || gnet.payable) {
      html += `<div class="card mb">
        <div class="flex between wrap">
          <h3 style="margin:0">👥 群組應收 / 應付 <span class="sub">另列顯示，不影響帳戶餘額</span></h3>
          <button class="btn sm" id="dashGoGroups">前往群組 →</button>
        </div>
        <div class="flex wrap mt">
          ${quickStat('別人欠我（應收）', fmt.hkd(gnet.receivable))}
          ${quickStat('我欠別人（應付）', fmt.hkd(gnet.payable))}
          ${quickStat('群組淨額', `${gnet.net >= 0 ? '+' : ''}${fmt.hkd(gnet.net)}`)}
        </div>
        <div class="muted tiny mt">此為你在各群組清算後的應收／應付，獨立於帳戶餘額之外，方便對照。</div>
      </div>`;
    }

    // 近期交易（置底，一打開即可見）
    html += `<div class="card dash-recent">
      <div class="flex between mb"><h3 style="margin:0">🧾 近期交易 <span class="sub">最近 ${recent.length} 筆</span></h3>
        <button class="btn sm" id="dashMore">查看全部 →</button></div>
      <div class="tbl-wrap"><table>
        <thead><tr><th>日期</th><th>商戶</th><th>分類</th><th class="num">金額</th></tr></thead>
        <tbody>${recent.map(t => {
          const c = App.data.getCategory(t.categoryId);
          return `<tr><td>${fmt.dateCn(t.date)}</td><td>${esc(t.merchant)}</td>
            <td><span class="chip">${c.icon} ${c.name}</span></td>
            <td class="num ${t.type === 'income' ? 'pos' : ''}">${t.type === 'income' ? '+' : '-'}${fmt.hkd(t.amountHKD)}</td></tr>`;
        }).join('') || '<tr><td colspan="4" class="muted" style="text-align:center;padding:16px">尚無交易，點右下角「＋」開始記帳</td></tr>'}</tbody>
      </table></div>
    </div>`;

    html += '</div>';
    root.innerHTML = html;

    const more = root.querySelector('#dashMore');
    if (more) more.addEventListener('click', () => App.router.go('reports'));
    const goGroups = root.querySelector('#dashGoGroups');
    if (goGroups) goGroups.addEventListener('click', () => App.router.go('groups'));
  },
};

// ── 小工具 ───────────────────────────────────────────────
function snapCard(lbl, val, tone) {
  const color = tone === 'red' ? 'var(--red)' : tone === 'green' ? 'var(--green)'
    : tone === 'yellow' ? 'var(--yellow)' : 'var(--accent)';
  return `<div class="card" style="padding:12px"><div class="muted tiny">${lbl}</div>
    <div style="font-size:1.25rem;font-weight:800;color:${color}">${val}</div></div>`;
}
function acctRow(a) {
  const fmt = App.fmt;
  const isForeign = a.currency !== 'HKD';
  return `<div class="acct" data-id="${a.id}">
    <div>
      <div class="name">${esc(a.name)} <span class="badge cur">${a.currency}</span></div>
      <div class="meta">${esc(a.institution || '')}</div>
    </div>
    <div style="text-align:right">
      <div class="${a.balance < 0 ? 'neg' : ''}" style="font-weight:800">${fmt.money(a.balance, a.currency)}</div>
      ${isForeign ? `<div class="tiny muted">≈ ${fmt.hkd(App.store.accountHKD(a))}</div>` : ''}
    </div>
  </div>`;
}
function quickStat(lbl, val) {
  return `<span class="chip">${lbl}：<b>${val}</b></span>`;
}
function adviceFor(pct) {
  const S = App.store, fmt = App.fmt;
  if (pct >= 100) {
    const over = fmt.hkd(S.monthTotals(S.ledger().id).expense - S.budgetOf(S.ledger().id).total);
    return `<div class="advice red">🚨 已超支 <b>${over}</b>。節流建議：暫停非必要訂閱、改用大眾運輸、本月餐飲外食降至每週 2 次。</div>`;
  }
  if (pct >= 80) {
    const remain = fmt.hkd(S.budgetOf(S.ledger().id).total - S.monthTotals(S.ledger().id).expense);
    return `<div class="advice">⚠️ 已達預算 ${fmt.pct(pct)}，本月僅剩 <b>${remain}</b>，建議控制購物與娛樂支出。</div>`;
  }
  return '';
}
function goalMini(g) {
  const fmt = App.fmt;
  const pct = g.target ? g.saved / g.target * 100 : 0;
  const cls = pct >= 100 ? '' : (pct >= 80 ? 'warn' : '');
  return `<div class="goal-mini">
    <div class="flex between"><b>${g.icon || '🎯'} ${esc(g.name)}</b><span class="muted tiny">${fmt.pct(pct)}</span></div>
    <div class="muted tiny">${fmt.hkd(g.saved)} / ${fmt.hkd(g.target)}${g.deadline ? ' · ' + esc(g.deadline) : ''}</div>
    <div class="progress ${cls} mt"><span style="width:${Math.min(pct, 100)}%"></span></div>
  </div>`;
}
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
