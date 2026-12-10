/* ============================================================
 * settlement.js — 群組「最佳清算路徑計算器」
 * 以各成員淨額 + 貪心配對，求出最少轉帳次數的結算方案。
 * ============================================================ */
window.App = window.App || {};
App.settlement = (function () {

  /**
   * 依墊支／還款紀錄計算每位成員淨額
   * entries:
   *   - 墊支：{ payer, amountHKD, shares: {memberId: 分擔額} }
   *   - 還款：{ type:'repayment', from, to, amountHKD }（from 把錢還給 to）
   * 回傳 { memberId: net }（正=應收，負=應付）
   */
  function netBalances(entries) {
    const net = {};
    entries.forEach(e => {
      const amt = Number(e.amountHKD || 0);
      if (e.type === 'repayment') {
        // 還款：付錢方欠款減少（淨額上升），收錢方應收減少（淨額下降）
        net[e.from] = (net[e.from] || 0) + amt;
        net[e.to] = (net[e.to] || 0) - amt;
        return;
      }
      const payer = e.payer;
      net[payer] = (net[payer] || 0) + amt;
      Object.keys(e.shares || {}).forEach(m => {
        net[m] = (net[m] || 0) - Number(e.shares[m] || 0);
      });
    });
    Object.keys(net).forEach(k => { net[k] = Math.round(net[k] * 100) / 100; });
    return net;
  }

  /**
   * 貪心最小轉帳：每次用最大債權人抵銷最大債務人。
   * 回傳 [{ from, to, amount }]
   */
  function minimizeTransfers(net) {
    const creditors = [];
    const debtors = [];
    Object.keys(net).forEach(m => {
      const v = net[m];
      if (v > 0.01) creditors.push({ id: m, v: v });
      else if (v < -0.01) debtors.push({ id: m, v: -v });
    });
    creditors.sort((a, b) => b.v - a.v);
    debtors.sort((a, b) => b.v - a.v);

    const transfers = [];
    let i = 0, j = 0;
    while (i < debtors.length && j < creditors.length) {
      const pay = Math.min(debtors[i].v, creditors[j].v);
      if (pay > 0.01) {
        transfers.push({ from: debtors[i].id, to: creditors[j].id, amount: Math.round(pay * 100) / 100 });
      }
      debtors[i].v -= pay;
      creditors[j].v -= pay;
      if (debtors[i].v <= 0.01) i++;
      if (creditors[j].v <= 0.01) j++;
    }
    return transfers;
  }

  function fullSettle(entries) {
    const net = netBalances(entries);
    const transfers = minimizeTransfers(net);
    return { net, transfers };
  }

  return { netBalances, minimizeTransfers, fullSettle };
})();
