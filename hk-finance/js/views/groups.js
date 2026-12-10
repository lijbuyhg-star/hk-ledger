/* ============================================================
 * views/groups.js — 群組與借貸清算（最佳清算路徑計算器）
 *   支援兩種紀錄：墊支（payer 先付、成員分擔）、還款（欠款人把錢還給墊付人）。
 *   「我」＝建立群組時第一位成員（標記 isMe），用於彙總個人應收／應付。
 * ============================================================ */
window.App = window.App || {}; App.views = App.views || {};

App.views.groups = {
  title: '群組清算',
  _selected: null,

  render(root) {
    const S = App.store, fmt = App.fmt;
    const groups = S.groupsOf(S.get().activeLedgerId);
    let g = groups.find(x => x.id === this._selected) || groups[0];
    this._selected = g ? g.id : null;

    if (!groups.length) {
      root.innerHTML = `<div class="section-title">👥 群組與借貸清算</div>
        <div class="card"><div class="notice">此帳本尚無群組。建立群組後即可記錄墊支與還款，並自動算出最少轉帳次數的結算方案。</div>
        <button class="btn primary mt" id="btnNewGroup">＋ 建立群組</button></div>`;
      this._bind(root, null);
      return;
    }

    const entries = S.groupEntriesOf(g.id);
    const { net, transfers } = App.settlement.fullSettle(entries);
    const nameOf = (id) => (g.members.find(m => m.id === id) || { name: id }).name;
    const me = S.myMemberOf(g);
    const myNet = me ? (net[me.id] || 0) : 0;

    root.innerHTML = `
      <div class="section-title">👥 群組與借貸清算</div>
      <div class="card mb">
        <div class="flex between wrap">
          <div class="flex">
            <label style="margin:0">群組</label>
            <select id="grpSel" style="width:auto">${groups.map(x => `<option value="${x.id}" ${x.id === g.id ? 'selected' : ''}>${esc(x.name)}（${x.members.length} 人）</option>`).join('')}</select>
          </div>
          <div class="flex wrap">
            <button class="btn sm" id="btnNewGroup">＋ 群組</button>
            <button class="btn sm primary" id="btnAddEntry">＋ 墊支</button>
            <button class="btn sm green" id="btnAddRepay">💵 還款</button>
          </div>
        </div>
        ${me ? `<div class="notice mt">你是本群組的「<b>${esc(me.name)}</b>」，目前淨額 <b class="${myNet >= 0 ? 'pos' : 'neg'}">${myNet >= 0 ? '+' : ''}${fmt.hkd(myNet)}</b>（${myNet >= 0 ? '別人尚欠你' : '你尚欠別人'} ${fmt.hkd(Math.abs(myNet))}）。</div>` : ''}
      </div>

      <div class="grid cols-2">
        <div class="card">
          <h3>💠 各成員淨額 <span class="sub">正=應收，負=應付（HKD）</span></h3>
          ${g.members.map(m => {
            const v = net[m.id] || 0;
            const isMe = me && m.id === me.id;
            return `<div class="acct"><div class="name">${esc(m.name)}${isMe ? ' <span class="badge">我</span>' : ''}</div>
              <div class="${v > 0 ? 'pos' : (v < 0 ? 'neg' : '')}" style="font-weight:800">${v > 0 ? '+' : ''}${fmt.hkd(v)}</div></div>`;
          }).join('')}
        </div>

        <div class="card">
          <h3>🧮 最佳清算路徑 <span class="sub">最少轉帳次數</span></h3>
          ${transfers.length ? transfers.map(t => `
            <div class="acct"><div class="name">${esc(nameOf(t.from))} <span class="muted">→</span> ${esc(nameOf(t.to))}</div>
              <div style="font-weight:800">${fmt.hkd(t.amount)}</div></div>`).join('')
            : '<div class="notice">已全部結清，無需轉帳 ✅</div>'}
          <div class="notice mt">只需 <b>${transfers.length}</b> 次轉帳即可完成全組結算（${g.members.length} 人 → 最多 ${Math.max(g.members.length - 1, 0)} 次）。</div>
        </div>
      </div>

      <div class="card mt">
        <h3>📋 墊支 / 還款明細 <span class="sub">${entries.length} 筆</span></h3>
        <div class="tbl-wrap"><table>
          <thead><tr><th>日期</th><th>類型</th><th>說明</th><th class="num">金額</th><th>分擔 / 對象</th><th></th></tr></thead>
          <tbody>${entries.slice().sort((a, b) => b.date.localeCompare(a.date)).map(e => e.type === 'repayment' ? `
            <tr><td>${e.date}</td><td><span class="chip">💵 還款</span></td><td>${esc(e.desc || '還款')}</td>
              <td class="num">${fmt.hkd(e.amountHKD)}</td>
              <td>${esc(nameOf(e.from))} <span class="muted">還給</span> ${esc(nameOf(e.to))}</td>
              <td><button class="btn sm ghost red grp-del" data-id="${e.id}">刪</button></td></tr>`
            : `
            <tr><td>${e.date}</td><td><span class="chip">🧾 墊支</span></td><td>${esc(e.desc)}</td>
              <td class="num">${fmt.hkd(e.amountHKD)}</td>
              <td>${esc(nameOf(e.payer))} 先付 · ${Object.keys(e.shares || {}).map(m => `<span class="chip">${esc(nameOf(m))} ${fmt.hkd(e.shares[m])}</span>`).join(' ')}</td>
              <td><button class="btn sm ghost red grp-del" data-id="${e.id}">刪</button></td></tr>`).join('')
            || '<tr><td colspan="6" class="muted" style="text-align:center;padding:14px">尚無紀錄</td></tr>'}</tbody>
        </table></div>
      </div>`;

    this._bind(root, g);
  },

  _bind(root, g) {
    const S = App.store;
    const sel = root.querySelector('#grpSel');
    if (sel) sel.addEventListener('change', (e) => { App.views.groups._selected = e.target.value; App.views.groups.render(root); });

    root.querySelector('#btnNewGroup').addEventListener('click', () => {
      App.ui.openModal('建立群組', `
        <div class="field"><label>群組名稱</label><input id="ngName" placeholder="例：朋友旅行團" /></div>
        <div class="field"><label>成員（以「、」或逗號分隔，第一位視為「我」）</label><input id="ngMembers" value="我、阿明、小美" /></div>
        <div class="muted tiny mb">第一位成員會標記為「我」，用於彙總你的應收／應付淨額。</div>
        <button class="btn primary" id="ngSave">建立</button>`, (body) => {
        body.querySelector('#ngSave').addEventListener('click', () => {
          const names = body.querySelector('#ngMembers').value.split(/[、,，]/).map(s => s.trim()).filter(Boolean);
          if (names.length < 2) return toast('至少 2 位成員');
          S.addGroup({
            name: body.querySelector('#ngName').value.trim() || '新群組',
            members: names.map((n, i) => ({ id: i === 0 ? 'me' : ('m' + i), name: n, isMe: i === 0 })),
          });
          App.ui.closeModal(); toast('已建立群組');
        });
      });
    });

    if (!g) return;

    const memberOptions = () => g.members.map(m => `<option value="${m.id}">${esc(m.name)}</option>`).join('');

    // 刪除紀錄
    root.querySelectorAll('.grp-del').forEach(b => b.addEventListener('click', () => {
      if (confirm('刪除此紀錄？')) { S.removeGroupEntry(b.dataset.id); App.views.groups.render(root); }
    }));

    // 新增墊支
    root.querySelector('#btnAddEntry').addEventListener('click', () => {
      App.ui.openModal('新增墊支紀錄', `
        <div class="row"><div class="field"><label>說明</label><input id="aeDesc" placeholder="例：晚餐" /></div>
          <div class="field"><label>墊付人（先付錢的人）</label><select id="aePayer">${memberOptions()}</select></div></div>
        <div class="field"><label>總金額 (HKD)</label><input type="number" step="0.01" id="aeAmt" /></div>
        <div class="field"><label>參與分擔的成員（依人頭平分）</label>
          ${g.members.map(m => `<label class="flex" style="margin:0 0 4px"><input type="checkbox" class="ae-part" value="${m.id}" checked style="width:auto" /> ${esc(m.name)}</label>`).join('')}</div>
        <button class="btn primary" id="aeSave">新增（依人頭平分）</button>`, (body) => {
        body.querySelector('#aeSave').addEventListener('click', () => {
          const amt = parseFloat(body.querySelector('#aeAmt').value) || 0;
          const parts = Array.prototype.slice.call(body.querySelectorAll('.ae-part:checked')).map(c => c.value);
          if (!amt || parts.length < 1) return toast('請輸入金額並選擇成員');
          const share = Math.round(amt / parts.length * 100) / 100;
          const shares = {}; parts.forEach((p, i) => shares[p] = i === parts.length - 1 ? Math.round((amt - share * (parts.length - 1)) * 100) / 100 : share);
          S.addGroupEntry({
            groupId: g.id, type: 'advance', date: App.fmt.date(new Date()), desc: body.querySelector('#aeDesc').value.trim() || '墊支',
            payer: body.querySelector('#aePayer').value, amountHKD: amt, shares,
          });
          App.ui.closeModal(); toast('已新增紀錄');
          App.views.groups.render(root);
        });
      });
    });

    // 新增還款
    root.querySelector('#btnAddRepay').addEventListener('click', () => {
      const me = S.myMemberOf(g);
      App.ui.openModal('新增還款紀錄', `
        <div class="muted tiny mb">還款＝欠款人把錢還給墊付人，會同時減少雙方的應收／應付。</div>
        <div class="row"><div class="field"><label>還款人（付錢方）</label><select id="rpFrom">${memberOptions()}</select></div>
          <div class="field"><label>收款人（收錢方）</label><select id="rpTo">${memberOptions()}</select></div></div>
        <div class="row"><div class="field"><label>金額 (HKD)</label><input type="number" step="0.01" id="rpAmt" /></div>
          <div class="field"><label>日期</label><input id="rpDate" data-cal readonly value="${App.fmt.date(new Date())}" /></div></div>
        <button class="btn green" id="rpSave">新增還款</button>`, (body) => {
        if (me) {
          body.querySelector('#rpFrom').value = me.id;
          const others = g.members.find(m => m.id !== me.id);
          if (others) body.querySelector('#rpTo').value = others.id;
        }
        body.querySelector('#rpSave').addEventListener('click', () => {
          const amt = parseFloat(body.querySelector('#rpAmt').value) || 0;
          const from = body.querySelector('#rpFrom').value, to = body.querySelector('#rpTo').value;
          if (!amt) return toast('請輸入金額');
          if (from === to) return toast('還款人與收款人不可相同');
          S.addGroupEntry({
            groupId: g.id, type: 'repayment', date: body.querySelector('#rpDate').value || App.fmt.date(new Date()),
            desc: '還款', from, to, amountHKD: amt,
          });
          App.ui.closeModal(); toast('已新增還款紀錄');
          App.views.groups.render(root);
        });
      });
    });
  },
};

function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
