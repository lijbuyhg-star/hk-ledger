/* ============================================================
 * currency.js — 多幣種匯率與折算（基準：HKD）
 * 即時匯率來源：open.er-api.com（ExchangeRate-API 免費端點，免金鑰、支援 CORS）
 * 抓取失敗時沿用最近一次成功的匯率或 config.js 預設表。
 * ============================================================ */
window.App = window.App || {};
App.currency = (function () {
  const LIVE_URL = () => App.config.liveRateUrl || 'https://open.er-api.com/v6/latest/HKD';
  let rates = Object.assign({}, App.config.baseRates);
  let lastUpdated = null;
  let source = '內建預設表';
  const listeners = [];

  function getRates() { return Object.assign({}, rates); }
  function getLastUpdated() { return lastUpdated; }
  function getSource() { return source; }
  function list() { return Object.keys(rates); }

  function rate(cur) { return rates[cur] != null ? rates[cur] : 1; }

  /** 將外幣金額折算為 HKD */
  function toHKD(amount, cur) {
    if (cur === 'HKD' || !cur) return Number(amount) || 0;
    return (Number(amount) || 0) * rate(cur);
  }

  /** 由 HKD 換算成指定幣別 */
  function fromHKD(amountHKD, cur) {
    if (cur === 'HKD' || !cur) return Number(amountHKD) || 0;
    return (Number(amountHKD) || 0) / rate(cur);
  }

  /** 資產顯示幣別換算：回傳以 displayCur 表示的金額 */
  function convertFromHKD(amountHKD, displayCur) { return fromHKD(amountHKD, displayCur); }

  /** 向可信 API 抓取即時匯率（base = HKD）。回傳 { ok, at } 或 { ok:false, error } */
  async function fetchLive() {
    try {
      const res = await fetch(LIVE_URL(), { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      if (!data || !data.rates) throw new Error('回傳格式異常');
      const next = { HKD: 1 };
      Object.keys(rates).forEach(c => {
        if (c === 'HKD') return;
        const r = data.rates[c];                      // 1 HKD = r 外幣
        next[c] = r ? +(1 / r).toFixed(6) : rates[c]; // 換算為 1 外幣 = ? HKD
      });
      rates = next;
      lastUpdated = new Date();
      source = 'open.er-api.com（即時）';
      emit();
      return { ok: true, at: lastUpdated };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }

  function setRate(cur, value) { rates[cur] = Number(value) || 0; lastUpdated = new Date(); source = '手動設定'; emit(); }
  function resetRates() { rates = Object.assign({}, App.config.baseRates); lastUpdated = new Date(); source = '內建預設表'; emit(); }

  function onChange(fn) { listeners.push(fn); }
  function emit() { listeners.forEach(fn => { try { fn(getRates()); } catch (e) {} }); }

  return {
    getRates, getLastUpdated, getSource, list, rate, toHKD, fromHKD, convertFromHKD,
    fetchLive, setRate, resetRates, onChange,
  };
})();
