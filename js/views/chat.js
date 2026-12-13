/* ============================================================
 * views/chat.js — AI 財務助手（獨立頁）
 * 複用 App.ai（NVIDIA，經 Supabase 代理或前端直連）；
 * 未連接 AI 時，改用本機統計生成基本財務摘要作答。
 * ============================================================ */
window.App = window.App || {}; App.views = App.views || {};

App.views.chat = {
  title: 'AI 助手',
  _msgs: [],     // { role:'user'|'assistant', text }
  _busy: false,
  _log: null,

  render(root) {
    const ready = App.ai.isReady();
    root.innerHTML = `
      <div class="section-title">🤖 AI 財務助手</div>
      <div class="card chat-wrap">
        <div class="chat-head">
          <div class="chat-avatar">🤖</div>
          <div class="chat-id">
            <b>財務助手</b>
            <span class="chat-status ${ready ? 'on' : 'off'}">${ready ? '● 已連接 AI' : '○ 本機模式'}</span>
          </div>
          <div class="spacer"></div>
          <button class="btn sm ghost" id="chatClear" title="清空對話紀錄">🗑 清除</button>
        </div>
        <div class="chat-hint">${ready
          ? '💡 已連接 AI。可就你的帳本提問，例如「本月邊類花最多？」「點樣先可以儲多啲錢？」'
          : '⚠️ 未連接 AI，將以本機統計提供基本財務摘要。可到右上角 ⚙️「設定」填入 NVIDIA 金鑰以啟用完整對話。'}</div>
        <div class="chat-log" id="chatLog"></div>
        <div class="chat-quick" id="chatQuick">
          ${['本月支出分析', '邊類花最多？', '點樣可以儲多啲錢？', '預測下個月支出']
            .map(q => `<button class="btn sm ghost chat-chip" data-q="${esc(q)}">${esc(q)}</button>`).join('')}
        </div>
        <div class="chat-input">
          <textarea id="chatText" rows="1" placeholder="輸入你的財務問題…（Enter 傳送，Shift+Enter 換行）"></textarea>
          <button class="btn primary" id="chatSend">傳送</button>
        </div>
      </div>`;

    this._log = root.querySelector('#chatLog');
    this._bind(root);
    if (!this._msgs.length) this._push('assistant', this._greeting());
    this._draw();
  },

  _bind(root) {
    const send = () => this._send(root);
    root.querySelector('#chatSend').addEventListener('click', send);
    const ta = root.querySelector('#chatText');
    const autoGrow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 140) + 'px'; };
    ta.addEventListener('input', autoGrow);
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
    });
    root.querySelectorAll('.chat-chip').forEach(b => b.addEventListener('click', () => {
      ta.value = b.dataset.q; autoGrow(); send();
    }));
    const clr = root.querySelector('#chatClear');
    if (clr) clr.addEventListener('click', () => {
      this._msgs = [];
      this._push('assistant', this._greeting());
      this._draw();
      toast('已清除對話');
    });
  },

  async _send(root) {
    if (this._busy) return;
    const ta = root.querySelector('#chatText');
    const q = ta.value.trim();
    if (!q) return;
    ta.value = '';
    ta.style.height = 'auto';

    this._push('user', q);
    this._draw();

    if (!App.ai.isReady()) {
      const code = App.ai.unavailableCode() || 'AI_001';
      try { console.error('[ai] 錯誤代碼 ' + code + '：' + App.ai.errText(code)); } catch (e) {}
      this._push('assistant', this._localAnswer(q));
      this._draw();
      return;
    }

    this._busy = true;
    this._push('assistant', '…');
    this._draw();
    try {
      const history = this._msgs.filter(m => m.text !== '…').map(m => ({ role: m.role, content: m.text }));
      const ans = await App.ai.chat(history, this._context());
      this._msgs.pop();
      this._push('assistant', String(ans || '').trim() || '（AI 沒有回覆內容，請再試一次）');
    } catch (e) {
      this._msgs.pop();
      this._push('assistant', '❌ 發生錯誤：' + e.message + '\n已改用本機摘要：\n' + this._localAnswer(q));
    }
    this._busy = false;
    this._draw();
  },

  _push(role, text) { this._msgs.push({ role, text }); },

  _draw() {
    if (!this._log) return;
    this._log.innerHTML = this._msgs.map(m => {
      const typing = m.role === 'assistant' && m.text === '…';
      const ava = m.role === 'user' ? '🧑' : '🤖';
      return `<div class="chat-msg ${m.role}">
        <div class="chat-ava">${ava}</div>
        <div class="bubble">${typing ? '<span class="typing"><i></i><i></i><i></i></span>' : mdToHtml(m.text)}</div>
      </div>`;
    }).join('');
    this._log.scrollTop = this._log.scrollHeight;
  },

  _greeting() {
    const S = App.store, fmt = App.fmt;
    const t = S.monthTotals(S.ledger().id);
    return `你好！我係你的財務助手 👋\n本月收支：收入 ${fmt.hkd(t.income)}、支出 ${fmt.hkd(t.expense)}、淨結餘 ${fmt.hkd(t.net)}。\n你可以問我「本月邊類花最多？」「點樣可以儲多啲錢？」等問題。`;
  },

  /** 目前帳本的財務摘要（作為 AI 對話上下文） */
  _context() {
    const S = App.store, fmt = App.fmt;
    const led = S.ledger();
    const month = fmt.monthKey(new Date());
    const t = S.monthTotals(led.id, month);
    const spend = Object.entries(S.categorySpend(led.id, month)).sort((a, b) => b[1] - a[1]).slice(0, 5)
      .map(([id, v]) => App.data.getCategory(id).name + ' ' + fmt.hkd(v)).join('、') || '（無）';
    const accts = S.accountsOf(led.id).map(a => a.name + '（' + a.currency + ' 餘額 ' + a.balance + '）').join('、') || '（無）';
    const now = new Date();
    const months = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const mk = fmt.monthKey(d);
      const tt = S.monthTotals(led.id, mk);
      months.push(mk + ' 收 ' + Math.round(tt.income) + ' / 支 ' + Math.round(tt.expense));
    }
    const gnet = S.groupNetOf(led.id);
    // 本月群組現金流（我的墊支＝我的支出；收回借款＝我的收入）
    const gfl = S.groupFlows(led.id).filter(f => fmt.monthKey(new Date(f.date)) === month);
    const advOut = gfl.filter(f => f.categoryId === 'grp_advance').reduce((a, f) => a + f.amountHKD, 0);
    const repayIn = gfl.filter(f => f.categoryId === 'grp_repay_in').reduce((a, f) => a + f.amountHKD, 0);
    return [
      '帳本：' + led.name,
      '本月（' + month + '）收入 ' + fmt.hkd(t.income) + '、支出 ' + fmt.hkd(t.expense) + '、淨結餘 ' + fmt.hkd(t.net),
      '※ 上述數字已包含群組墊支／還款：我代墊出去的錢計入支出，別人還錢給我計入收入。',
      '本月我墊支（代付）' + fmt.hkd(advOut) + '、收回借出款 ' + fmt.hkd(repayIn),
      '本月支出前幾名：' + spend,
      '帳戶：' + accts,
      '近 6 個月收支：' + months.join('；'),
      '群組應收 ' + fmt.hkd(gnet.receivable) + '、應付 ' + fmt.hkd(gnet.payable) + '（應收＝別人尚欠我，屬資產不計收入；收回時才計收入）',
    ].join('\n');
  },

  /** 未連接 AI 時的本機摘要回答 */
  _localAnswer(q) {
    const S = App.store, fmt = App.fmt;
    const led = S.ledger();
    const month = fmt.monthKey(new Date());
    const t = S.monthTotals(led.id, month);
    const spend = Object.entries(S.categorySpend(led.id, month)).sort((a, b) => b[1] - a[1]);
    const topName = spend.length ? (App.data.getCategory(spend[0][0]).name + '（' + fmt.hkd(spend[0][1]) + '）') : '（暫無支出）';

    if (/最多|邊類|哪類|分類|分析/.test(q)) {
      return `本月支出最高的分類是 ${topName}。\n本月總支出 ${fmt.hkd(t.expense)}。\n・收入 ${fmt.hkd(t.income)}\n・淨結餘 ${fmt.hkd(t.net)}`;
    }
    if (/儲|存|省|慳|理財/.test(q)) {
      return t.net > 0
        ? `本月淨結餘 ${fmt.hkd(t.net)}，屬正數 👍\n・建議把其中約一半（${fmt.hkd(t.net / 2)}）轉入儲蓄或投資\n・佔比最高支出為 ${topName}，可優先檢視`
        : `本月入不敷支（淨結餘 ${fmt.hkd(t.net)}）。\n・建議先檢視佔比最高的支出：${topName}\n・暫停非必要訂閱、減少外食次數`;
    }
    if (/預測|下個月|未來/.test(q)) {
      return 'AI 趨勢預測請到「📈 統計分析 → 圖表分析」查看未來 3 個月收入 / 支出趨勢；未連接 AI 時僅顯示歷史實際數字。';
    }
    return `本月收入 ${fmt.hkd(t.income)}、支出 ${fmt.hkd(t.expense)}、淨結餘 ${fmt.hkd(t.net)}。\n支出最高為 ${topName}。\n（未連接 AI，僅提供本機摘要；設定 NVIDIA 金鑰可獲得完整分析。）`;
  },
};

/** 極簡 Markdown → HTML：轉義、**粗體**、換行 */
function mdToHtml(s) {
  let t = esc(s);
  t = t.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  return t.replace(/\n/g, '<br>');
}
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
