/* ============================================================
 * views/reports.js — 三大統計視角
 *   1) 交易明細（多重篩選 + 匯出 CSV）
 *   2) 月曆檢視（每日總收支）
 *   3) 圖表分析（分類圓餅、商戶排行、3 個月趨勢預測）
 * ============================================================ */
window.App = window.App || {}; App.views = App.views || {};

App.views.reports = {
  title: '統計分析',
  _tab: 'list',
  _calMonth: null,
  _charts: [],

  render(root) {
    root.innerHTML = `
      <div class="section-title">📈 統計分析</div>
      <div class="tabs" id="rpTabs">
        <button data-tab="list" class="${this._tab === 'list' ? 'active' : ''}">交易明細</button>
        <button data-tab="cal" class="${this._tab === 'cal' ? 'active' : ''}">月曆檢視</button>
        <button data-tab="chart" class="${this._tab === 'chart' ? 'active' : ''}">圖表分析</button>
      </div>
      <div id="rpBody"></div>`;

    root.querySelectorAll('#rpTabs button').forEach(b => b.addEventListener('click', () => {
      this._tab = b.dataset.tab;
      root.querySelectorAll('#rpTabs button').forEach(x => x.classList.toggle('active', x === b));
      this._renderTab(root.querySelector('#rpBody'));
    }));
    this._renderTab(root.querySelector('#rpBody'));
  },

  _renderTab(body) {
    this._destroyCharts();
    if (this._tab === 'list') this._renderList(body);
    else if (this._tab === 'cal') this._renderCal(body);
    else this._renderChart(body);
  },

  _destroyCharts() { this._charts.forEach(c => { try { c.destroy(); } catch (e) {} }); this._charts = []; },

  // ── 1) 交易明細 ─────────────────────────────────────────
  _renderList(body) {
    const S = App.store, fmt = App.fmt;
    const accounts = S.accountsOf(S.get().activeLedgerId);
    body.innerHTML = `
      <div class="card mb">
        <div class="row">
          <div class="field"><label>關鍵字（商戶 / 備註）</label><input id="fKw" placeholder="例：譚仔" /></div>
          <div class="field"><label>帳戶</label><select id="fAcct"><option value="">全部</option>${accounts.map(a => `<option value="${a.id}">${esc(a.name)}</option>`).join('')}</select></div>
          <div class="field"><label>分類</label><select id="fCat"><option value="">全部</option>${App.data.categories.map(c => `<option value="${c.id}">${c.icon} ${c.name}</option>`).join('')}</select></div>
          <div class="field"><label>期間</label><select id="fMon"><option value="all">全部</option><option value="cur">本月</option><option value="last">上月</option></select></div>
        </div>
        <div class="flex between">
          <span class="chip" id="fCount">—</span>
          <button class="btn sm" id="fExport">⬇ 匯出 CSV</button>
        </div>
      </div>
      <div class="card"><div class="tbl-wrap"><table>
        <thead><tr><th>日期</th><th>商戶</th><th>分類</th><th>帳戶</th><th class="num">原幣</th><th class="num">HKD</th><th>來源</th><th></th></tr></thead>
        <tbody id="fBody"></tbody>
      </table></div></div>`;

    const apply = () => {
      const kw = body.querySelector('#fKw').value.trim().toLowerCase();
      const acct = body.querySelector('#fAcct').value;
      const cat = body.querySelector('#fCat').value;
      const mon = body.querySelector('#fMon').value;
      const now = new Date();
      const curMK = fmt.monthKey(now);
      const lastMK = fmt.monthKey(new Date(now.getFullYear(), now.getMonth() - 1, 1));

      let rows = S.ledgerTransactions(S.get().activeLedgerId).filter(t => {
        if (kw && (t.merchant + ' ' + (t.note || '')).toLowerCase().indexOf(kw) < 0) return false;
        if (acct && t.accountId !== acct) return false;
        if (cat && t.categoryId !== cat) return false;
        const mk = fmt.monthKey(new Date(t.date));
        if (mon === 'cur' && mk !== curMK) return false;
        if (mon === 'last' && mk !== lastMK) return false;
        return true;
      }).sort((a, b) => b.date.localeCompare(a.date));

      body.querySelector('#fCount').textContent = `篩選結果：${rows.length} 筆`;
      body.querySelector('#fBody').innerHTML = rows.map(t => {
        const c = App.data.getCategory(t.categoryId);
        const a = S.accountById(t.accountId);
        return `<tr data-id="${t.id}">
          <td>${t.date}</td><td>${esc(t.merchant)}</td>
          <td><span class="chip">${c.icon} ${c.name}</span></td>
          <td>${a ? esc(a.name) : '—'}</td>
          <td class="num">${fmt.money(t.amount, t.currency)}</td>
          <td class="num ${t.type === 'income' ? 'pos' : ''}">${t.type === 'income' ? '+' : '-'}${fmt.hkd(t.amountHKD)}</td>
          <td class="tiny muted">${esc(t.source || '')}</td>
          <td><button class="btn sm ghost red tx-del">刪</button></td></tr>`;
      }).join('') || '<tr><td colspan="8" class="muted" style="text-align:center;padding:16px">沒有符合條件的交易</td></tr>';

      body.querySelectorAll('.tx-del').forEach(b => b.addEventListener('click', (e) => {
        const id = e.target.closest('tr').dataset.id;
        if (confirm('刪除此交易？（不會自動回補帳戶餘額）')) { S.deleteTransaction(id); toast('已刪除'); apply(); }
      }));

      body.querySelector('#fExport').onclick = () => exportCSV(rows);
    };

    ['#fKw', '#fAcct', '#fCat', '#fMon'].forEach(sel => {
      const el = body.querySelector(sel);
      el.addEventListener(sel === '#fKw' ? 'input' : 'change', apply);
    });
    apply();
  },

  // ── 2) 月曆檢視 ─────────────────────────────────────────
  _renderCal(body) {
    const S = App.store, fmt = App.fmt;
    if (!this._calMonth) this._calMonth = new Date();
    const m = this._calMonth;
    const y = m.getFullYear(), mo = m.getMonth();
    const first = new Date(y, mo, 1);
    const startDow = first.getDay();
    const daysIn = new Date(y, mo + 1, 0).getDate();

    // 每日彙總
    const daily = {};
    S.ledgerTransactions(S.get().activeLedgerId).forEach(t => {
      const d = new Date(t.date);
      if (d.getFullYear() !== y || d.getMonth() !== mo) return;
      const day = d.getDate();
      daily[day] = daily[day] || { in: 0, out: 0 };
      if (t.type === 'income') daily[day].in += t.amountHKD; else daily[day].out += t.amountHKD;
    });
    const total = Object.values(daily).reduce((a, d) => ({ in: a.in + d.in, out: a.out + d.out }), { in: 0, out: 0 });

    const heads = ['日', '一', '二', '三', '四', '五', '六'];
    let cells = heads.map(h => `<div class="cal-head">${h}</div>`).join('');
    for (let i = 0; i < startDow; i++) cells += '<div class="cal-cell empty"></div>';
    const today = new Date();
    for (let d = 1; d <= daysIn; d++) {
      const rec = daily[d] || { in: 0, out: 0 };
      const isToday = (y === today.getFullYear() && mo === today.getMonth() && d === today.getDate());
      cells += `<div class="cal-cell ${isToday ? 'today' : ''}">
        <div class="d">${d}</div>
        ${rec.out ? `<div class="out">-${fmt.num(rec.out, 0)}</div>` : ''}
        ${rec.in ? `<div class="in">+${fmt.num(rec.in, 0)}</div>` : ''}
      </div>`;
    }

    body.innerHTML = `
      <div class="card mb">
        <div class="flex between">
          <button class="btn sm" id="calPrev">◀ 上月</button>
          <b style="font-size:1.05rem">${y} 年 ${mo + 1} 月</b>
          <button class="btn sm" id="calNext">下月 ▶</button>
        </div>
        <div class="flex wrap mt">
          <span class="chip">本月收入 <b class="pos">${fmt.hkd(total.in)}</b></span>
          <span class="chip">本月支出 <b class="neg">${fmt.hkd(total.out)}</b></span>
          <span class="chip">淨額 <b>${fmt.hkd(total.in - total.out)}</b></span>
        </div>
      </div>
      <div class="card"><div class="cal-grid">${cells}</div></div>`;

    body.querySelector('#calPrev').addEventListener('click', () => { this._calMonth = new Date(y, mo - 1, 1); this._renderTab(body); });
    body.querySelector('#calNext').addEventListener('click', () => { this._calMonth = new Date(y, mo + 1, 1); this._renderTab(body); });
  },

  // ── 3) 圖表分析 ─────────────────────────────────────────
  _renderChart(body) {
    const S = App.store, fmt = App.fmt;
    const lid = S.get().activeLedgerId;
    const month = fmt.monthKey(new Date());
    const gnet = S.groupNetOf(lid);

    body.innerHTML = `
      <div class="card">
        <div class="flex between wrap">
          <h3 style="margin:0">📊 支出分析 <span class="sub">本月</span></h3>
          <div class="chart-toggle" id="chToggle">
            <button data-c="pie" class="active">🥧 分類圓餅</button>
            <button data-c="bar">🏪 商戶排行</button>
          </div>
        </div>
        <div class="chart-switch mt"><canvas id="chartMain" height="240"></canvas></div>
        <div class="muted tiny mt">點擊圖表本身，或右上角切換，即可在圓餅圖與條形圖之間變更檢視。</div>
      </div>
      ${(gnet.receivable || gnet.payable) ? `<div class="card mt">
        <div class="flex between wrap">
          <h3 style="margin:0">👥 群組應收 / 應付 <span class="sub">另列顯示，不計入收支</span></h3>
          <button class="btn sm" id="rpGoGroups">前往群組 →</button>
        </div>
        <div class="flex wrap mt">
          <span class="chip">別人欠我（應收）：<b class="pos">${fmt.hkd(gnet.receivable)}</b></span>
          <span class="chip">我欠別人（應付）：<b class="neg">${fmt.hkd(gnet.payable)}</b></span>
          <span class="chip">群組淨額：<b>${gnet.net >= 0 ? '+' : ''}${fmt.hkd(gnet.net)}</b></span>
        </div>
        <div class="muted tiny mt">此為你在各群組清算後的應收／應付，獨立於帳戶收支之外。</div>
      </div>` : ''}
      <div class="card mt"><h3>🔮 未來 3 個月收入 / 支出趨勢 <span class="sub">近 6 個月實際 + AI 預測</span></h3>
        <canvas id="chartTrend" height="120"></canvas>
        <div class="muted tiny mt">📱 在手機上「長按 / 拖動」圖表即可查看每個月的實際數字。</div>
        <div class="notice mt" id="trendNote">🤖 正在準備趨勢…</div></div>`;

    const rpGo = body.querySelector('#rpGoGroups');
    if (rpGo) rpGo.addEventListener('click', () => App.router.go('groups'));

    if (!window.Chart) { body.querySelectorAll('canvas').forEach(c => c.outerHTML = '<div class="notice">Chart.js 未載入（可能離線），請連線後重試。</div>'); return; }

    // 圓餅 / 條形 共用資料
    const spend = S.categorySpend(lid, month);
    const pieEntries = Object.entries(spend).sort((a, b) => b[1] - a[1]);
    const pieLabels = pieEntries.map(([id]) => { const c = App.data.getCategory(id); return c.icon + ' ' + c.name; });
    const pieColors = pieEntries.map(([id]) => App.data.getCategory(id).color);
    const pieData = pieEntries.map(([, v]) => Math.round(v * 100) / 100);
    const rank = S.merchantRank(lid, month).slice(0, 8).reverse();

    const self = this;
    let kind = this._mainKind || 'pie';
    let main = null;

    const drawMain = () => {
      if (main) { try { main.destroy(); } catch (e) {} const i = self._charts.indexOf(main); if (i >= 0) self._charts.splice(i, 1); main = null; }
      const cv = body.querySelector('#chartMain');
      if (!cv) return;
      if (kind === 'bar') {
        main = new Chart(cv, {
          type: 'bar',
          data: { labels: rank.map(r => r[0]), datasets: [{ data: rank.map(r => Math.round(r[1] * 100) / 100), backgroundColor: '#38bdf8', borderRadius: 5 }] },
          options: {
            indexAxis: 'y',
            interaction: { mode: 'nearest', intersect: false },
            plugins: {
              legend: { display: false },
              tooltip: Object.assign(tipCfg(), { callbacks: { label: (ctx) => ' 支出：' + App.fmt.hkd(ctx.parsed.x) } }),
            },
            scales: { x: { ticks: { color: '#93a1c4' }, grid: { color: '#26325a' } }, y: { ticks: { color: '#93a1c4' }, grid: { display: false } } },
          },
        });
      } else {
        main = new Chart(cv, {
          type: 'doughnut',
          data: { labels: pieLabels, datasets: [{ data: pieData, backgroundColor: pieColors, borderColor: '#16203c', borderWidth: 2 }] },
          options: {
            interaction: { mode: 'nearest', intersect: false },
            plugins: {
              legend: { position: 'right', labels: { color: '#93a1c4', boxWidth: 12, font: { size: 11 } } },
              tooltip: Object.assign(tipCfg(), {
                callbacks: {
                  label: (ctx) => {
                    const tot = ctx.dataset.data.reduce((a, b) => a + b, 0) || 1;
                    return ' ' + App.fmt.hkd(ctx.parsed) + '（' + App.fmt.pct(ctx.parsed / tot * 100) + '）';
                  },
                },
              }),
            },
          },
        });
      }
      self._charts.push(main);
    };

    const syncToggle = () => body.querySelectorAll('#chToggle button').forEach(x => x.classList.toggle('active', x.dataset.c === kind));
    const setKind = (k) => { kind = k; self._mainKind = k; syncToggle(); drawMain(); };

    drawMain();
    syncToggle();
    body.querySelectorAll('#chToggle button').forEach(b => b.addEventListener('click', () => setKind(b.dataset.c)));
    const cvMain = body.querySelector('#chartMain');
    if (cvMain) cvMain.addEventListener('click', () => setKind(kind === 'pie' ? 'bar' : 'pie'));

    // 趨勢（近 6 月實際；未來 3 月交由 AI）
    const now = new Date();
    const labels = [], inSeries = [], outSeries = [], history = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const mk = fmt.monthKey(d);
      const tt = S.monthTotals(lid, mk);
      labels.push((d.getMonth() + 1) + '月');
      inSeries.push(Math.round(tt.income));
      outSeries.push(Math.round(tt.expense));
      history.push({ month: mk, income: Math.round(tt.income), expense: Math.round(tt.expense) });
    }

    const trendChart = new Chart(body.querySelector('#chartTrend'), {
      type: 'line',
      data: {
        labels,
        datasets: [
          { label: '收入', data: inSeries, borderColor: '#22c55e', backgroundColor: 'rgba(34,197,94,.12)', fill: true, tension: .3 },
          { label: '支出', data: outSeries, borderColor: '#ef4444', backgroundColor: 'rgba(239,68,68,.12)', fill: true, tension: .3 },
        ],
      },
      options: {
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { labels: { color: '#93a1c4' } },
          tooltip: Object.assign(tipCfg(), {
            mode: 'index', intersect: false,
            callbacks: { label: (ctx) => ' ' + ctx.dataset.label + '：' + App.fmt.hkd(ctx.parsed.y) },
          }),
        },
        scales: { x: { ticks: { color: '#93a1c4' }, grid: { color: '#26325a' } }, y: { ticks: { color: '#93a1c4' }, grid: { color: '#26325a' } } },
      },
    });
    this._charts.push(trendChart);

    this._aiForecast(trendChart, body, history, labels.length);
  },

  /**
   * 呼叫 AI 預測未來 3 個月收支；成功才畫出預測線。
   * 未連接 AI 時「不」提供估算，直接顯示錯誤。
   */
  async _aiForecast(chart, body, history, nActual) {
    const fmt = App.fmt, note = body.querySelector('#trendNote'), n = nActual;

    const applyForecast = (fc) => {
      if (!this._charts.includes(chart)) return; // 已被銷毀（切換分頁）
      const inData = chart.data.datasets[0].data.slice(0, n);
      const outData = chart.data.datasets[1].data.slice(0, n);
      const labels = chart.data.labels.slice(0, n);
      const fcIn = new Array(n - 1).fill(null).concat([inData[n - 1]], fc.map(x => Math.round(x.income)));
      const fcOut = new Array(n - 1).fill(null).concat([outData[n - 1]], fc.map(x => Math.round(x.expense)));
      fc.forEach(x => labels.push((new Date(x.month + '-01').getMonth() + 1) + '月*'));
      const base = chart.data.datasets.filter(d => d.label === '收入' || d.label === '支出');
      chart.data.labels = labels;
      chart.data.datasets = base.concat([
        { label: '收入（AI 預測）', data: fcIn, borderColor: '#22c55e', borderDash: [6, 4], pointStyle: 'rectRot', tension: .3, fill: false },
        { label: '支出（AI 預測）', data: fcOut, borderColor: '#ef4444', borderDash: [6, 4], pointStyle: 'rectRot', tension: .3, fill: false },
      ]);
      chart.update();
    };

    const sum = fc => fc.reduce((a, x) => ({ i: a.i + x.income, e: a.e + x.expense }), { i: 0, e: 0 });

    if (!App.ai.isReady()) {
      note.className = 'notice mt';
      note.innerHTML = '❌ <b>未連接 AI</b>，無法顯示未來 3 個月收入趨勢預測。<br>請按左下角 ⚙「設定」連接 AI（填入 NVIDIA 金鑰，或設定 Supabase 代理）後再試。';
      return;
    }

    note.className = 'notice mt';
    note.innerHTML = '🤖 AI 正在根據近 6 個月數據預測未來 3 個月收支…';
    try {
      const seriesText = history.map(h => `${h.month}：收入 ${h.income}、支出 ${h.expense}`).join('\n');
      const r = await App.ai.forecast(seriesText);
      const fc = ((r && r.forecast) || []).slice(0, 3);
      if (!fc.length) throw new Error('AI 未回傳預測結果');
      applyForecast(fc);
      const t = sum(fc);
      note.innerHTML = `🤖 <b>AI 預測</b>：未來 3 個月預估總收入 <b class="pos">${fmt.hkd(t.i)}</b>、總支出 <b class="neg">${fmt.hkd(t.e)}</b>，淨額 <b>${fmt.hkd(t.i - t.e)}</b>。` +
        (r.summary ? `<br>${esc(r.summary)}` : '');
    } catch (e) {
      note.innerHTML = `❌ <b>AI 預測失敗</b>（${esc(e.message)}）。請檢查左下角 ⚙「設定」中的 AI 連線後重試。`;
    }
  },
};

function exportCSV(rows) {
  const head = ['日期', '商戶', '分類', '帳戶', '原幣金額', '幣別', 'HKD金額', '類型', '來源', '備註'];
  const lines = [head.join(',')];
  rows.forEach(t => {
    const a = App.store.accountById(t.accountId);
    const c = App.data.getCategory(t.categoryId);
    lines.push([
      t.date, q(t.merchant), q(c.name), q(a ? a.name : ''), t.amount, t.currency, t.amountHKD, t.type, q(t.source || ''), q(t.note || ''),
    ].join(','));
  });
  const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = 'hk-ledger-' + App.fmt.date(new Date()) + '.csv';
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  URL.revokeObjectURL(url);
  toast('已匯出 ' + rows.length + ' 筆交易');
}
function q(s) { s = String(s == null ? '' : s); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
/** 圖表 tooltip 共用樣式：統一深色底，手機長按 / 觸控時清楚顯示數值 */
function tipCfg() {
  return {
    backgroundColor: 'rgba(11,16,32,.94)', borderColor: '#26325a', borderWidth: 1,
    titleColor: '#e8edf7', bodyColor: '#e8edf7', padding: 10, displayColors: true,
  };
}
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
