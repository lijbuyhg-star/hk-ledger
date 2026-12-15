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
  _selectedTx: new Set(),   // 交易明細多選（跨重繪保留）

  render(root) {
    root.innerHTML = `
      <div class="section-title">📈 統計分析</div>
      <div class="tabs" id="rpTabs">
        <button data-tab="list" class="${this._tab === 'list' ? 'active' : ''}">交易明細</button>
        <button data-tab="cal" class="${this._tab === 'cal' ? 'active' : ''}">月曆檢視</button>
        <button data-tab="chart" class="${this._tab === 'chart' ? 'active' : ''}">圖表分析</button>
        <button data-tab="insight" class="${this._tab === 'insight' ? 'active' : ''}">🔎 洞察</button>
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
    else if (this._tab === 'insight') this._renderInsight(body);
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
          <div class="field"><label>分類</label><select id="fCat"><option value="">全部</option>${App.data.categories.map(c => `<option value="${c.id}">${esc(c.icon)} ${esc(c.name)}</option>`).join('')}</select></div>
          <div class="field"><label>期間</label><select id="fMon"><option value="all">全部</option><option value="cur">本月</option><option value="last">上月</option></select></div>
        </div>
        <div class="flex between wrap">
          <span class="chip" id="fCount">—</span>
          <div class="flex">
            <button class="btn sm ghost" id="fSelectAll">全選</button>
            <button class="btn sm ghost" id="fTrash">🗑 垃圾桶</button>
            <button class="btn sm" id="fExport">⬇ 匯出 CSV</button>
          </div>
        </div>
      </div>
      <div class="card">
        <div class="muted tiny mb">📱 點每筆右側 ✏️ 可編輯（日期、金額、幣別、分類、帳戶、對象、備註）；手指向左滑動即可刪除（刪除後可到「垃圾桶」還原）；或勾選多筆後，按上方「已選」列一次刪除。</div>
        <div class="pick-float hidden" id="fFloat">
          <span class="tiny" id="fPicked">已選 0 筆</span>
          <button class="btn red" id="fDel">🗑 刪除</button>
        </div>
        <div class="txn-list" id="fBody"></div>
      </div>`;

    const fBody = body.querySelector('#fBody');

    // 勾選（事件委派）
    fBody.addEventListener('change', (e) => {
      const chk = e.target.closest('.txn-chk'); if (!chk) return;
      if (chk.checked) this._selectedTx.add(chk.dataset.id); else this._selectedTx.delete(chk.dataset.id);
      this._syncFloat(body);
    });

    // 單筆編輯 / 刪除：左滑露出「刪除」鈕 / 桌面 🗑（事件委派）
    fBody.addEventListener('click', async (e) => {
      const editBtn = e.target.closest('.txn-edit');
      if (editBtn) { App.ui.openTxEditor(editBtn.dataset.id); return; }
      const btn = e.target.closest('.swipe-del, .txn-x'); if (!btn) return;
      const id = btn.dataset.id;
      const t = S.get().transactions.find(x => x.id === id);
      const ok = await App.ui.confirm({
        title: '刪除交易', okText: '確定刪除', danger: true,
        message: `刪除此交易？\n${t ? t.date + '　' + t.merchant + '　' + fmt.hkd(t.amountHKD) : ''}\n（不會自動回補帳戶餘額；可到「🗑 垃圾桶」還原）`,
      });
      if (!ok) return;
      this._selectedTx.delete(id);
      S.deleteTransaction(id);
      toast('已刪除 1 筆');
    });

    // 全選 / 取消全選
    body.querySelector('#fSelectAll').addEventListener('click', () => {
      const chks = body.querySelectorAll('.txn-chk');
      const on = this._selectedTx.size < chks.length;
      chks.forEach(c => { c.checked = on; if (on) this._selectedTx.add(c.dataset.id); else this._selectedTx.delete(c.dataset.id); });
      this._syncFloat(body);
    });

    // 批次刪除
    body.querySelector('#fDel').addEventListener('click', async () => {
      const ids = Array.from(this._selectedTx);
      if (!ids.length) return toast('請先勾選要刪除的交易');
      const ok = await App.ui.confirm({
        title: '刪除交易', okText: '確定刪除', danger: true,
        message: `確認刪除已選的 ${ids.length} 筆交易？\n（不會自動回補帳戶餘額；可到「🗑 垃圾桶」還原）`,
      });
      if (!ok) return;
      this._selectedTx.clear();
      S.deleteTransactions(ids);
      toast('已刪除 ' + ids.length + ' 筆');
    });

    // 垃圾桶：還原誤刪的交易
    body.querySelector('#fTrash').addEventListener('click', openTrashModal);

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

      // 清掉已不在清單中的已選項
      const idSet = new Set(rows.map(t => t.id));
      this._selectedTx.forEach(id => { if (!idSet.has(id)) this._selectedTx.delete(id); });

      body.querySelector('#fCount').textContent = `篩選結果：${rows.length} 筆`;
      fBody.innerHTML = rows.map(txnCard).join('')
        || '<div class="empty-state"><div>📭</div><div>沒有符合條件的交易</div></div>';

      // 還原勾選狀態、綁定左滑
      fBody.querySelectorAll('.txn-chk').forEach(c => { c.checked = this._selectedTx.has(c.dataset.id); });
      App.ui.bindSwipe(fBody);
      this._syncFloat(body);

      body.querySelector('#fExport').onclick = () => exportCSV(rows);
    };

    ['#fKw', '#fAcct', '#fCat', '#fMon'].forEach(sel => {
      const el = body.querySelector(sel);
      el.addEventListener(sel === '#fKw' ? 'input' : 'change', apply);
    });
    apply();
  },

  /** 同步「多選」浮動刪除列與全選按鈕的狀態 */
  _syncFloat(body) {
    const bar = body.querySelector('#fFloat');
    const all = body.querySelector('#fSelectAll');
    if (bar) {
      const n = this._selectedTx.size;
      if (n) {
        bar.classList.remove('hidden');
        bar.querySelector('#fPicked').textContent = `已選 ${n} 筆`;
        document.body.classList.add('has-pickbar');   // 固定列顯示時隱藏 FAB
      } else {
        bar.classList.add('hidden');
        document.body.classList.remove('has-pickbar');
      }
    }
    if (all) {
      const total = body.querySelectorAll('.txn-chk').length;
      all.textContent = (total && this._selectedTx.size >= total) ? '取消全選' : '全選';
    }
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

    // 每日彙總 + 當日明細
    const daily = {};
    const dailyTx = {};
    S.ledgerTransactions(S.get().activeLedgerId).forEach(t => {
      const d = new Date(t.date);
      if (d.getFullYear() !== y || d.getMonth() !== mo) return;
      const day = d.getDate();
      daily[day] = daily[day] || { in: 0, out: 0 };
      if (t.type === 'income') daily[day].in += t.amountHKD; else daily[day].out += t.amountHKD;
      (dailyTx[day] = dailyTx[day] || []).push(t);
    });
    const total = Object.values(daily).reduce((a, d) => ({ in: a.in + d.in, out: a.out + d.out }), { in: 0, out: 0 });

    const heads = ['日', '一', '二', '三', '四', '五', '六'];
    let cells = heads.map(h => `<div class="cal-head">${h}</div>`).join('');
    for (let i = 0; i < startDow; i++) cells += '<div class="cal-cell empty"></div>';
    const today = new Date();
    for (let d = 1; d <= daysIn; d++) {
      const rec = daily[d] || { in: 0, out: 0 };
      const isToday = (y === today.getFullYear() && mo === today.getMonth() && d === today.getDate());
      const has = !!(rec.in || rec.out);
      const net = rec.in - rec.out;
      cells += `<div class="cal-cell ${isToday ? 'today' : ''} ${has ? 'has-data' : ''}" ${has ? `data-day="${d}"` : ''}>
        <div class="d">${d}</div>
        ${rec.out ? `<div class="out">-${fmt.num(rec.out, 0)}</div>` : ''}
        ${rec.in ? `<div class="in">+${fmt.num(rec.in, 0)}</div>` : ''}
        ${has ? `<div class="dot ${net >= 0 ? 'pos' : 'neg'}"></div>` : ''}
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
      <div class="card">
        <div class="muted tiny mb">📱 點擊有金額的日期格，即可查看當日交易明細。</div>
        <div class="cal-grid">${cells}</div>
      </div>`;

    body.querySelector('#calPrev').addEventListener('click', () => { this._calMonth = new Date(y, mo - 1, 1); this._renderTab(body); });
    body.querySelector('#calNext').addEventListener('click', () => { this._calMonth = new Date(y, mo + 1, 1); this._renderTab(body); });
    body.querySelectorAll('.cal-cell.has-data').forEach(c => c.addEventListener('click', () => {
      openDayModal(y, mo, +c.dataset.day, dailyTx[+c.dataset.day] || []);
    }));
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
          <button class="btn sm" id="rpGoGroups">查看借錢清單 →</button>
        </div>
        <div class="flex wrap mt">
          <span class="chip">別人欠我（應收）：<b class="pos">${fmt.hkd(gnet.receivable)}</b></span>
          <span class="chip">我欠別人（應付）：<b class="neg">${fmt.hkd(gnet.payable)}</b></span>
          <span class="chip">群組淨額：<b>${gnet.net >= 0 ? '+' : ''}${fmt.hkd(gnet.net)}</b></span>
        </div>
        <div class="muted tiny mt">此為你在各群組清算後的應收／應付，獨立於帳戶收支之外。</div>
      </div>` : ''}
      <div class="card mt"><h3>🔮 未來 3 個月收入 / 支出趨勢 <span class="sub">近 6 個月實際 + AI 預測</span></h3>
        <div class="trend-wrap"><canvas id="chartTrend" height="300"></canvas></div>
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
    // 注意：送給 AI 的歷史序列會排除「別人還錢給我」的一次性收入（loan_in／群組還款），
    //       若把一次性還款當成固定收入，AI 會高估未來收入，故預測不採計。
    const now = new Date();
    const labels = [], inSeries = [], outSeries = [], history = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const mk = fmt.monthKey(d);
      const tt = S.monthTotals(lid, mk);
      const repay = S.repaymentIncome(lid, mk);   // 該月「別人還錢給我」收入
      labels.push((d.getMonth() + 1) + '月');
      inSeries.push(Math.round(tt.income));
      outSeries.push(Math.round(tt.expense));
      history.push({ month: mk, income: Math.round(Math.max(0, tt.income - repay)), expense: Math.round(tt.expense) });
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
        responsive: true, maintainAspectRatio: false,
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
      const code = App.ai.unavailableCode() || 'AI_001';
      try { console.error('[ai] 錯誤代碼 ' + code + '：' + App.ai.errText(code)); } catch (e) {}
      if (App.ui && App.ui.toast) App.ui.toast('❌ 未使用 AI（錯誤代碼 ' + code + '）');
      note.className = 'notice mt';
      note.innerHTML = '❌ <b>未使用 AI</b>（錯誤代碼 <b>' + code + '</b>）：' + esc(App.ai.errText(code)) +
        '<br>無法顯示未來 3 個月收支預測。請按右上角 ⚙️「設定」連接 AI（設定 Supabase 代理，或於本機填入 NVIDIA 金鑰）後再試。';
      return;
    }

    note.className = 'notice mt';
    note.innerHTML = '🤖 AI 正在根據近 6 個月數據預測未來 3 個月收支…';
    try {
      const seriesText = history.map(h => `${h.month}：收入 ${h.income}、支出 ${h.expense}`).join('\n');
      const r = await App.ai.forecast(seriesText);
      const fc = ((r && r.forecast) || []).slice(0, 3);
      if (!fc.length) throw App.ai.err('AI_008');
      applyForecast(fc);
      const t = sum(fc);
      const model = (App.config.ai && App.config.ai.model) || 'AI 模型';
      if (App.ui && App.ui.toast) App.ui.toast('✅ 已使用 AI 完成預測');
      note.innerHTML = '✅ <b>已使用 AI</b>　<span class="tiny muted">模型：' + esc(model) + '</span><br>' +
        `🤖 未來 3 個月預估總收入 <b class="pos">${fmt.hkd(t.i)}</b>、總支出 <b class="neg">${fmt.hkd(t.e)}</b>，淨額 <b>${fmt.hkd(t.i - t.e)}</b>。` +
        (r.summary ? `<br>${esc(r.summary)}` : '') +
        '<br><span class="tiny">（預測已排除「別人還錢給我」等一次性收入）</span>';
    } catch (e) {
      const code = e.code || 'AI_009';
      if (!e.code) { try { console.error('[ai] 錯誤代碼 ' + code + '：' + e.message); } catch (err) {} }
      if (App.ui && App.ui.toast) App.ui.toast('❌ 未使用 AI（錯誤代碼 ' + code + '）');
      note.innerHTML = `❌ <b>未使用 AI</b>（錯誤代碼 <b>${code}</b>）：${esc(e.message)}。請檢查右上角 ⚙️「設定」中的 AI 連線後重試。`;
    }
  },

  // ── 4) 洞察（環比 / 同比、淨資產走勢、AI 花費分析）──────────
  _renderInsight(body) {
    const S = App.store, fmt = App.fmt;
    const lid = S.get().activeLedgerId;
    const now = new Date();
    const mk = (y, m) => fmt.monthKey(new Date(y, m, 1));
    const cur = S.monthTotals(lid, mk(now.getFullYear(), now.getMonth()));
    const prev = S.monthTotals(lid, mk(now.getFullYear(), now.getMonth() - 1));
    const yoy = S.monthTotals(lid, mk(now.getFullYear() - 1, now.getMonth()));

    // 淨資產走勢：以目前淨資產回推各月底（假設餘額變動僅來自記帳收支）
    const accounts = S.accountsOf(lid);
    const curNet = accounts.reduce((s, a) => s + S.accountHKD(a), 0);
    const labels = [], netSeries = [];
    for (let i = 5; i >= 0; i--) {
      const end = new Date(now.getFullYear(), now.getMonth() - i + 1, 0);
      let after = 0;
      for (let j = 0; j <= i - 1; j++) after += S.monthTotals(lid, mk(now.getFullYear(), now.getMonth() - j)).net;
      labels.push((end.getMonth() + 1) + '月');
      netSeries.push(Math.round((curNet - after) * 100) / 100);
    }

    body.innerHTML = `
      <div class="card mb">
        <h3>📊 環比 / 同比 <span class="sub">本月 vs 上月 vs 去年同月</span></h3>
        <div class="tbl-wrap">
          <table>
            <thead><tr><th>項目</th><th class="num">本月</th><th class="num">上月</th><th class="num">環比</th><th class="num">去年同月</th><th class="num">同比</th></tr></thead>
            <tbody>
              ${cmpRow('收入', cur.income, prev.income, yoy.income, 'pos')}
              ${cmpRow('支出', cur.expense, prev.expense, yoy.expense, 'neg')}
              ${cmpRow('淨結餘', cur.net, prev.net, yoy.net, '')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card mb">
        <h3>📈 淨資產走勢 <span class="sub">近 6 個月月底（折 HKD）</span></h3>
        <div class="trend-wrap"><canvas id="insightNet" height="300"></canvas></div>
        <div class="muted tiny mt">以目前帳戶總餘額回推各月底淨資產（假設餘額變動僅來自你的記帳收支，實際以銀行結單為準）。</div>
      </div>

      <div class="card">
        <div class="flex between wrap">
          <h3 style="margin:0">🤖 AI 花費洞察 <span class="sub">異常偵測與節流建議</span></h3>
          <button class="btn primary" id="insightAsk">分析本月花費</button>
        </div>
        <div class="notice mt" id="insightNote">按「分析本月花費」，AI 會比較本月與上月各分類變化，指出異常與可節省的地方。</div>
      </div>`;

    const ask = body.querySelector('#insightAsk');
    if (ask) ask.addEventListener('click', () => this._aiInsight(body));

    if (!window.Chart) {
      const cv = body.querySelector('#insightNet');
      if (cv) cv.outerHTML = '<div class="notice">Chart.js 未載入（可能離線），請連線後重試。</div>';
      return;
    }
    const ch = new Chart(body.querySelector('#insightNet'), {
      type: 'line',
      data: { labels, datasets: [{ label: '淨資產', data: netSeries, borderColor: '#38bdf8', backgroundColor: 'rgba(56,189,248,.14)', fill: true, tension: .3, pointRadius: 4 }] },
      options: {
        responsive: true, maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { labels: { color: '#93a1c4' } },
          tooltip: Object.assign(tipCfg(), { callbacks: { label: (ctx) => ' 淨資產：' + App.fmt.hkd(ctx.parsed.y) } }),
        },
        scales: { x: { ticks: { color: '#93a1c4' }, grid: { color: '#26325a' } }, y: { ticks: { color: '#93a1c4' }, grid: { color: '#26325a' } } },
      },
    });
    this._charts.push(ch);
  },

  /** 呼叫 AI 比較本月與上月花費，給出異常偵測與節流建議 */
  async _aiInsight(body) {
    const S = App.store, fmt = App.fmt;
    const note = body.querySelector('#insightNote');
    if (!App.ai.isReady()) {
      const code = App.ai.unavailableCode() || 'AI_001';
      try { console.error('[ai] 錯誤代碼 ' + code + '：' + App.ai.errText(code)); } catch (e) {}
      note.innerHTML = '❌ <b>未連接 AI</b>（錯誤代碼 <b>' + code + '</b>）：' + esc(App.ai.errText(code)) +
        '。請按右上角 ⚙️「設定」連接 AI（設定 Supabase 代理，或於本機填入 NVIDIA 金鑰）後再試。';
      return;
    }
    const led = S.ledger();
    const now = new Date();
    const mk = (y, m) => fmt.monthKey(new Date(y, m, 1));
    const curMK = mk(now.getFullYear(), now.getMonth());
    const prevMK = mk(now.getFullYear(), now.getMonth() - 1);
    const curSpend = S.categorySpend(led.id, curMK);
    const prevSpend = S.categorySpend(led.id, prevMK);
    const lines = App.data.categories.filter(c => c.type === 'expense' && ((curSpend[c.id] || 0) || (prevSpend[c.id] || 0)))
      .map(c => `${c.name}：本月 ${Math.round(curSpend[c.id] || 0)}、上月 ${Math.round(prevSpend[c.id] || 0)}`);
    const rank = S.merchantRank(led.id, curMK).slice(0, 8).map(r => `${r[0]} ${Math.round(r[1])}`);
    const t = S.monthTotals(led.id, curMK), p = S.monthTotals(led.id, prevMK);
    const ctx =
      `帳本：${led.name}｜本月（${curMK}）收入 ${Math.round(t.income)}、支出 ${Math.round(t.expense)}；` +
      `上月（${prevMK}）收入 ${Math.round(p.income)}、支出 ${Math.round(p.expense)}。\n` +
      `各分類本月 vs 上月：\n${lines.join('\n') || '（無資料）'}\n` +
      `本月主要商戶：${rank.join('、') || '（無）'}`;
    note.innerHTML = '🤖 AI 正在分析你的花費…';
    try {
      const out = await App.ai.chat([{ role: 'user', content: '請比較我本月與上月各分類的變化，指出異常或超支的地方，並給 3 點具體可行的節流建議。' }], ctx);
      note.innerHTML = esc(out || '（AI 沒有回覆內容）').replace(/\n/g, '<br>');
    } catch (e) {
      const code = e.code || 'AI_009';
      if (!e.code) { try { console.error('[ai] 錯誤代碼 ' + code + '：' + e.message); } catch (err) {} }
      note.innerHTML = '❌ <b>AI 分析失敗</b>（錯誤代碼 <b>' + code + '</b>）：' + esc(e.message) + '。請檢查 ⚙️「設定」中的 AI 連線。';
    }
  },
};

/** 環比 / 同比表格列 */
function cmpRow(label, curV, prevV, yoyV, tone) {
  const fmt = App.fmt;
  const cls = tone ? tone : '';
  return `<tr>
    <td>${label}</td>
    <td class="num ${cls}"><b>${fmt.hkd(curV)}</b></td>
    <td class="num muted">${fmt.hkd(prevV)}</td>
    <td class="num">${deltaBadge(curV, prevV, label === '支出')}</td>
    <td class="num muted">${fmt.hkd(yoyV)}</td>
    <td class="num">${deltaBadge(curV, yoyV, label === '支出')}</td>
  </tr>`;
}
/** 變化率徽章：支出增加為紅、減少為綠；收入/淨額增加為綠 */
function deltaBadge(curV, baseV, invert) {
  if (!baseV) return '<span class="muted tiny">—</span>';
  const d = (curV - baseV) / Math.abs(baseV) * 100;
  const up = d >= 0;
  const good = invert ? !up : up;
  const color = Math.abs(d) < 0.05 ? 'muted' : (good ? 'pos' : 'neg');
  return `<span class="${color}">${up ? '▲' : '▼'} ${App.fmt.pct(Math.abs(d))}</span>`;
}

/** 垃圾桶：列出已刪除交易，可還原或永久清除 */
function openTrashModal() {
  const fmt = App.fmt, S = App.store;
  const list = S.trashOf();
  const rows = list.map(t => {
    const c = App.data.getCategory(t.categoryId);
    const a = S.accountById(t.accountId);
    return `<div class="acct">
      <div class="name">${esc(c.icon)} ${esc(t.merchant)}
        <div class="muted tiny">${t.date} · ${esc(c.name)} · ${a ? esc(a.name) : '—'} · 刪於 ${String(t._deletedAt || '').slice(0, 10)}</div></div>
      <div style="text-align:right">
        <div style="font-weight:800">${t.type === 'income' ? '+' : '-'}${fmt.hkd(t.amountHKD)}</div>
        <div class="acct-actions"><button class="btn sm primary tr-restore" data-id="${t.id}">還原</button></div>
      </div>
    </div>`;
  }).join('') || '<div class="empty-state"><div>🗑</div><div>垃圾桶是空的</div></div>';

  App.ui.openModal('🗑 垃圾桶', `
    <div class="muted tiny mb">刪除的交易會暫存在此（最多 100 筆），可隨時還原；還原後帳戶餘額不會自動變動。</div>
    <div>${rows}</div>
    ${list.length ? `<div class="flex between mt"><span class="muted tiny">共 ${list.length} 筆</span>
      <button class="btn sm ghost red" id="trClear">清空垃圾桶</button></div>` : ''}`, (body) => {
    body.querySelectorAll('.tr-restore').forEach(b => b.addEventListener('click', () => {
      if (S.restoreTrash(b.dataset.id)) { toast('已還原 1 筆交易'); openTrashModal(); }
    }));
    const cl = body.querySelector('#trClear');
    if (cl) cl.addEventListener('click', async () => {
      const ok = await App.ui.confirm({ title: '清空垃圾桶', okText: '確定清空', danger: true, message: '清空後將無法再還原，確定嗎？' });
      if (!ok) return;
      S.clearTrash(); toast('已清空垃圾桶'); openTrashModal();
    });
  });
}

/** 月曆：點擊某日 → 彈窗顯示該日交易明細 */
function openDayModal(y, mo, day, list) {
  const fmt = App.fmt, S = App.store;
  list = list.slice().sort((a, b) => b.date.localeCompare(a.date));
  const inSum = list.filter(t => t.type === 'income').reduce((s, t) => s + t.amountHKD, 0);
  const outSum = list.filter(t => t.type !== 'income').reduce((s, t) => s + t.amountHKD, 0);
  const rows = list.map(t => {
    const c = App.data.getCategory(t.categoryId);
    const a = S.accountById(t.accountId);
    return `<div class="acct"><div class="name">${esc(c.icon)} ${esc(t.merchant)}
        <div class="muted tiny">${esc(a ? a.name : '—')}${t.note ? ' · ' + esc(t.note) : ''}</div></div>
      <div class="${t.type === 'income' ? 'pos' : ''}" style="font-weight:800">${t.type === 'income' ? '+' : '-'}${fmt.hkd(t.amountHKD)}</div></div>`;
  }).join('');
  App.ui.openModal(`${y} 年 ${mo + 1} 月 ${day} 日`, `
    <div class="flex wrap mb">
      <span class="chip">收入 <b class="pos">${fmt.hkd(inSum)}</b></span>
      <span class="chip">支出 <b class="neg">${fmt.hkd(outSum)}</b></span>
      <span class="chip">淨額 <b>${fmt.hkd(inSum - outSum)}</b></span>
    </div>
    ${rows || '<div class="notice">當日無交易紀錄</div>'}`);
}

/** 單筆交易卡片（可左滑刪除；桌面顯示 🗑）*/
function txnCard(t) {
  const fmt = App.fmt, S = App.store;
  const c = App.data.getCategory(t.categoryId);
  const a = S.accountById(t.accountId);
  const isForeign = t.currency && t.currency !== 'HKD';
  return `<div class="txn swipe" data-id="${t.id}">
    <button class="swipe-del" data-id="${t.id}" aria-label="刪除">刪除</button>
    <div class="swipe-inner">
      <label class="txn-pick"><input type="checkbox" class="txn-chk" data-id="${t.id}" aria-label="選取" /></label>
      <div class="txn-main">
        <div class="txn-top">
          <span class="txn-merchant">${esc(t.merchant)}</span>
          <span class="txn-amt ${t.type === 'income' ? 'pos' : ''}">${t.type === 'income' ? '+' : '-'}${fmt.hkd(t.amountHKD)}</span>
        </div>
        <div class="txn-meta">
          <span class="chip">${esc(c.icon)} ${esc(c.name)}</span>
          <span class="muted tiny">${t.date}</span>
          <span class="muted tiny">${a ? esc(a.name) : '—'}</span>
          ${isForeign ? `<span class="muted tiny">${fmt.money(t.amount, t.currency)}</span>` : ''}
          ${t.source ? `<span class="badge src">${esc(t.source)}</span>` : ''}
        </div>
      </div>
      <button class="txn-edit" data-id="${t.id}" aria-label="編輯" title="編輯">✏️</button>
      <button class="txn-x" data-id="${t.id}" aria-label="刪除" title="刪除">🗑</button>
    </div>
  </div>`;
}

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
function q(s) {
  s = String(s == null ? '' : s);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;   // 防止以公式字元開頭造成 CSV 公式注入
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
/** 圖表 tooltip 共用樣式：統一深色底，手機長按 / 觸控時清楚顯示數值 */
function tipCfg() {
  return {
    backgroundColor: 'rgba(11,16,32,.94)', borderColor: '#26325a', borderWidth: 1,
    titleColor: '#e8edf7', bodyColor: '#e8edf7', padding: 10, displayColors: true,
  };
}
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
