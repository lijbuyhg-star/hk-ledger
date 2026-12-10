/* ============================================================
 * fmt.js — 數字、金額、日期格式化工具
 * ============================================================ */
window.App = window.App || {};
App.fmt = (function () {
  const CUR_SYMBOL = { HKD: 'HK$', USD: 'US$', JPY: '¥', CNY: 'CN¥', TWD: 'NT$', EUR: '€', GBP: '£', KRW: '₩' };

  function symbol(cur) { return CUR_SYMBOL[cur] || (cur + ' '); }

  function money(amount, cur) {
    cur = cur || App.config.baseCurrency;
    const n = Number(amount) || 0;
    const digits = (cur === 'JPY' || cur === 'KRW') ? 0 : 2;
    const s = n.toLocaleString('en-HK', { minimumFractionDigits: digits, maximumFractionDigits: digits });
    return symbol(cur) + s;
  }

  function hkd(amount) { return money(amount, 'HKD'); }

  function num(n, digits) {
    digits = digits == null ? 2 : digits;
    return (Number(n) || 0).toLocaleString('en-HK', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  }

  function pct(n) { return num(n, 1) + '%'; }

  function date(d) {
    if (!d) return '';
    const dt = (d instanceof Date) ? d : new Date(d);
    if (isNaN(dt)) return String(d);
    return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
  }

  function dateCn(d) {
    const dt = (d instanceof Date) ? d : new Date(d);
    return `${dt.getMonth() + 1}月${dt.getDate()}日`;
  }

  function monthKey(d) {
    const dt = (d instanceof Date) ? d : new Date(d);
    return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}`;
  }

  function pad(n) { return n < 10 ? '0' + n : '' + n; }

  function rel(d) {
    const dt = (d instanceof Date) ? d : new Date(d);
    const diff = Math.round((Date.now() - dt.getTime()) / 86400000);
    if (diff === 0) return '今天';
    if (diff === 1) return '昨天';
    if (diff === 2) return '前天';
    if (diff < 0) return Math.abs(diff) + ' 天後';
    return diff + ' 天前';
  }

  return { symbol, money, hkd, num, pct, date, dateCn, monthKey, pad, rel };
})();
