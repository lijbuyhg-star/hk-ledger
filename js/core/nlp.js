/* ============================================================
 * nlp.js — 前端智能規則引擎（AI 一句話記帳）
 * 以正則＋關鍵字詞庫把自然語言解析為結構化帳務，不依賴網路。
 * AI（NVIDIA）可用時會優先呼叫（見 core/ai.js），此引擎為後備與離線方案。
 * ============================================================ */
window.App = window.App || {};
App.nlp = (function () {

  // 已知商戶 → 分類
  const MERCHANTS = [
    ['譚仔三哥', 'food'], ['譚仔', 'food'], ['大家樂', 'food'], ['麥當勞', 'food'], ['吉野家', 'food'],
    ['翠華', 'food'], ['Starbucks', 'food'], ['星巴克', 'food'], ['壽司郎', 'food'], ['一蘭', 'food'],
    ['惠康', 'groceries'], ['Wellcome', 'groceries'], ['百佳', 'groceries'], ['ParknShop', 'groceries'],
    ['AEON', 'groceries'], ['7-Eleven', 'groceries'], ['OK便利店', 'groceries'], ['街市', 'groceries'],
    ['屈臣氏', 'health'], ['Watsons', 'health'], ['萬寧', 'health'], ['Mannings', 'health'],
    ['港鐵', 'transport'], ['MTR', 'transport'], ['九巴', 'transport'], ['KMB', 'transport'],
    ['城巴', 'transport'], ['的士', 'transport'], ['Uber', 'transport'], ['電車', 'transport'], ['天星', 'transport'],
    ['HKTVmall', 'shopping'], ['UNIQLO', 'shopping'], ['日本城', 'shopping'], ['IKEA', 'shopping'],
    ['唐吉訶德', 'shopping'], ['Don Quijote', 'shopping'], ['BicCamera', 'shopping'],
    ['中電', 'utilities'], ['CLP', 'utilities'], ['香港寬頻', 'utilities'], ['HKBN', 'utilities'], ['水務署', 'utilities'], ['煤氣', 'utilities'],
    ['Netflix', 'subscription'], ['Spotify', 'subscription'], ['Disney+', 'subscription'], ['iCloud', 'subscription'],
    ['海洋公園', 'entertainment'], ['迪士尼', 'entertainment'], ['USJ', 'entertainment'], ['環球影城', 'entertainment'], ['百老匯', 'entertainment'],
    ['AnyTime', 'fitness'], ['24/7 Fitness', 'fitness'],
    ['誠品', 'education'], ['Coursera', 'education'],
    ['Q-Pets', 'pets'], ['寵物店', 'pets'],
    ['AIA', 'insurance'], ['保險', 'insurance'],
    ['APA Hotel', 'travel'], ['酒店', 'travel'], ['溫泉', 'travel'], ['旅館', 'travel'],
  ];

  // 分類關鍵字（優先序）
  const CATEGORY_KEYWORDS = [
    ['salary', ['出糧', '薪酬', '月薪', '工資', '薪水']],
    ['bonus', ['花紅', '獎金', '分紅']],
    ['interest', ['利息', '股息']],
    ['gift_in', ['利是', '紅包', '收到款項', '注資']],
    ['loan_in', ['還款', '還錢', '收回', '還返', '還我', '還咗', '還左', '還俾我', '還畀我']],
    ['loan_out', ['借出', '借錢', '借款', '借俾', '借畀', '借給', '借给', '借了', '借咗', '墊支', '代墊', '幫墊', '墊付', '我先墊', '借']],
    ['rent', ['租金', '租樓', '業主', '管理費', '交租']],
    ['utilities', ['電費', '水費', '煤氣', '中電', '水務', '寬頻', '水電煤']],
    ['telecom', ['電話費', '手機月費', '上台', '數碼通', '3香港', '上網']],
    ['subscription', ['訂閱', 'netflix', 'spotify', 'disney', 'icloud', '月費制']],
    ['food', ['食', '吃', '餐', '早餐', '午餐', '晚餐', '下午茶', '咖啡', '飲茶', '米線', '拉麵', '壽司', '飯', '麵', '小食', 'tea', 'breakfast', 'lunch', 'dinner']],
    ['groceries', ['超市', '買餸', '餸', '雜貨', '街市', '便利店', '日用']],
    ['transport', ['地鐵', 'mtr', '港鐵', '巴士', '九巴', '城巴', '的士', 'uber', '電車', '小輪', '車費', '交通', 'call車', '機鐵']],
    ['shopping', ['購物', 'shopping', '買', '衫', '鞋', '電器', '雪櫃', '手機', '電腦', '手信', '家電']],
    ['entertainment', ['戲', '電影', '娛樂', '唱k', '卡拉ok', '酒吧', '過山車', '玩']],
    ['health', ['醫', '診所', '藥', '睇醫生', '牙醫', '健康']],
    ['travel', ['酒店', '機票', '旅館', '溫泉', '民宿', '住宿', '行程']],
    ['education', ['書', '課程', '補習', '學費', '進修']],
    ['insurance', ['保費', '保險']],
    ['fitness', ['健身', 'gym', 'fitness', '瑜伽']],
    ['pets', ['寵物', '貓', '狗', '獸醫']],
  ];

  const ACCOUNT_KEYWORDS = [
    ['八達通', 'octopus'], ['octopus', 'octopus'],
    ['payme', 'payme'], ['支付寶', 'alipay'], ['支付宝', 'alipay'], ['alipay', 'alipay'],
    ['信用卡', 'credit'], ['visa', 'credit'], ['amex', 'amex'], ['運通', 'amex'], ['匯豐信用卡', 'hsbc_cc'],
    ['現金', 'cash'], ['cash', 'cash'],
    ['日圓', 'jpy'], ['日元', 'jpy'], ['円', 'jpy'], ['jpy', 'jpy'], ['yen', 'jpy'],
    ['美元', 'usd'], ['美金', 'usd'], ['usd', 'usd'],
    ['人民幣', 'cny'], ['cny', 'cny'], ['rmb', 'cny'],
    ['滙豐', 'hsbc'], ['匯豐', 'hsbc'], ['hsbc', 'hsbc'],
    ['中銀', 'bochk'], ['中银', 'bochk'], ['bochk', 'bochk'],
    ['mox', 'mox'],
  ];

  const CURRENCY_WORDS = [
    ['港幣', 'HKD'], ['港元', 'HKD'], ['港纸', 'HKD'], ['hkd', 'HKD'], ['蚊', 'HKD'], ['港纸', 'HKD'],
    ['日元', 'JPY'], ['日圓', 'JPY'], ['円', 'JPY'], ['jpy', 'JPY'], ['yen', 'JPY'],
    ['美金', 'USD'], ['美元', 'USD'], ['usd', 'USD'],
    ['人民幣', 'CNY'], ['人民币', 'CNY'], ['cny', 'CNY'], ['rmb', 'CNY'],
  ];

  const NAME_POOL = ['阿明', '小美', '陳太', '阿強', '阿玲', '家姐', '細佬', '老媽', '爸'];

  function has(text, words) { return words.some(w => text.indexOf(w) >= 0); }

  function detectMerchant(text) {
    for (const [m, cat] of MERCHANTS) {
      if (text.indexOf(m) >= 0) return { merchant: m, categoryId: cat };
    }
    return null;
  }

  function detectCategory(text) {
    const lower = text.toLowerCase();
    for (const [cat, kws] of CATEGORY_KEYWORDS) {
      if (kws.some(k => lower.indexOf(k.toLowerCase()) >= 0)) return cat;
    }
    return null;
  }

  function detectCurrency(text) {
    const lower = text.toLowerCase();
    for (const [w, cur] of CURRENCY_WORDS) {
      if (lower.indexOf(w.toLowerCase()) >= 0) return cur;
    }
    return null;
  }

  /** 嘗試抓出句子中的對象（借貸對象／還錢的人）名字 */
  function detectPerson(text) {
    for (const n of NAME_POOL) { if (text.indexOf(n) >= 0) return n; }
    const m = text.match(/(?:俾|畀|還|借|向|欠|同|跟)([\u4e00-\u9fa5]{2,4})/);
    return m ? m[1] : '';
  }

  function detectAmount(text) {
    // 抓取所有數字（支援 1,200 / 12.5）
    const nums = [];
    const re = /(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)/g;
    let m;
    while ((m = re.exec(text)) !== null) {
      nums.push(parseFloat(m[1].replace(/,/g, '')));
    }
    if (!nums.length) return null;
    // 過濾明顯是「人數」「日期」的小數字（如 3 人平分、19 號）
    const candidates = nums.filter(n => n >= 1 && !(n <= 31 && /(號|号|月|月\d|人)/.test(text.slice(text.indexOf(String(n)) + String(n).length, text.indexOf(String(n)) + String(n).length + 2))));
    const pool = candidates.length ? candidates : nums;
    return Math.max.apply(null, pool);
  }

  function detectAccount(text, accounts) {
    const lower = text.toLowerCase();
    // 1) 先比對實際帳戶名稱
    for (const a of accounts) {
      if (a.name && lower.indexOf(a.name.toLowerCase()) >= 0) return a.id;
    }
    // 2) 關鍵字 → 代號，再找對應帳戶
    for (const [kw, code] of ACCOUNT_KEYWORDS) {
      if (lower.indexOf(kw) >= 0) {
        const found = accounts.find(a =>
          (code === 'credit' && a.group === 'credit') ||
          (code === 'cash' && a.group === 'cash') ||
          (code === 'octopus' && a.institution === 'Octopus') ||
          (code === 'payme' && a.institution === 'HSBC' && a.group === 'ewallet') ||
          (code === 'alipay' && a.institution === 'AlipayHK') ||
          (code === 'amex' && a.institution === 'AMEX') ||
          (code === 'hsbc_cc' && a.institution === 'HSBC' && a.group === 'credit') ||
          (code === 'jpy' && a.currency === 'JPY') ||
          (code === 'usd' && a.currency === 'USD') ||
          (code === 'cny' && a.currency === 'CNY') ||
          (code === 'hsbc' && a.institution === 'HSBC' && a.group === 'bank') ||
          (code === 'bochk' && a.institution === 'BOCHK') ||
          (code === 'mox' && a.institution === 'Mox')
        );
        if (found) return found.id;
      }
    }
    return null;
  }

  function detectDate(text) {
    const today = new Date();
    if (has(text, ['今日', '今天'])) return App.fmt.date(today);
    if (has(text, ['昨晚', '昨晚', '昨天', '尋日'])) { const d = new Date(today); d.setDate(d.getDate() - 1); return App.fmt.date(d); }
    if (has(text, ['前天', '前日'])) { const d = new Date(today); d.setDate(d.getDate() - 2); return App.fmt.date(d); }
    const wd = text.match(/上(?:星期|禮拜|周)([一二三四五六日天])/);
    if (wd) {
      const map = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0 };
      const target = map[wd[1]];
      const d = new Date(today);
      const cur = d.getDay();
      let diff = (cur - target) + 7;
      d.setDate(d.getDate() - diff);
      return App.fmt.date(d);
    }
    const md = text.match(/(\d{1,2})[月\/](\d{1,2})[日號号]?/);
    if (md) {
      const d = new Date(today.getFullYear(), parseInt(md[1]) - 1, parseInt(md[2]));
      return App.fmt.date(d);
    }
    return App.fmt.date(today);
  }

  /** 偵測拆帳：回傳 { participants:[names], splits:[{name,share}], splitType } */
  function detectSplit(text, amount) {
    const isSplit = has(text, ['平分', 'aa', 'AA', '一人一半', '對分', '均分', '攤分', '摊分', '夾份', '夹份', '夾錢', '各分']);
    const nMatch = text.match(/([三四五六二兩两\d]+)\s*人?\s*(?:平分|均分|夾份|夹份|分)/);
    const cn = { 二: 2, 兩: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6 };

    // 收集參與者姓名
    const names = ['我'];
    NAME_POOL.forEach(n => { if (text.indexOf(n) >= 0 && names.indexOf(n) < 0) names.push(n); });

    let participants = null;
    if (nMatch) {
      const raw = nMatch[1];
      const count = (/^\d+$/.test(raw) ? parseInt(raw) : cn[raw]) || 0;
      if (count >= 2) {
        participants = names.slice(0);
        while (participants.length < count) participants.push('朋友' + (participants.length));
        if (participants.length > count) participants = participants.slice(0, count);
      }
    } else if (isSplit) {
      participants = names.length >= 2 ? names : ['我', '朋友'];
    }

    if (!participants) return { participants: null, splits: null, splitType: 'none' };

    const n = participants.length;
    const share = Math.round((amount / n) * 100) / 100;
    const splits = participants.map((nm, i) => ({ name: nm, share: i === n - 1 ? Math.round((amount - share * (n - 1)) * 100) / 100 : share }));
    return { participants, splits, splitType: n === 2 ? 'half' : 'equal' };
  }

  function confidenceOf(merchant, amount, account, categoryId) {
    let score = 0;
    if (merchant) score += 1;
    if (amount != null) score += 1;
    if (account) score += 1;
    if (categoryId) score += 1;
    return score >= 3 ? 'high' : 'low';
  }

  /**
   * 主解析函式
   * @param {string} text 自然語言輸入
   * @param {object} opts { accounts, defaultAccountId, defaultCurrency }
   */
  function parse(text, opts) {
    opts = opts || {};
    const accounts = opts.accounts || [];
    const t = (text || '').trim();

    const m = detectMerchant(t);
    const catFromKw = detectCategory(t);
    const categoryId = (m && m.categoryId) || catFromKw || 'other_expense';
    const currency = detectCurrency(t) || opts.defaultCurrency || 'HKD';
    const amount = detectAmount(t);
    const accountId = detectAccount(t, accounts) || opts.defaultAccountId || (accounts[0] && accounts[0].id) || null;
    const date = detectDate(t);

    let merchant = m ? m.merchant : null;
    if (!merchant) {
      // 嘗試抓「在/去/食/買 + X」的 X
      const mm = t.match(/(?:在|去|同|跟|喺)\s*([\u4e00-\u9fa5A-Za-z0-9]{2,10})/);
      merchant = mm ? mm[1] : (t.slice(0, 12) || '未命名交易');
    }

    // 借貸：以對象名字作為商戶，方便在待驗證區核對
    const isLoan = categoryId === 'loan_in' || categoryId === 'loan_out';
    if (isLoan) {
      const person = detectPerson(t);
      if (person) merchant = person;
    }

    const split = detectSplit(t, amount || 0);
    const amountHKD = App.currency.toHKD(amount || 0, currency);

    return {
      source: 'AI 一句話',
      confidence: confidenceOf(m, amount, accountId, catFromKw || (m && m.categoryId)),
      date, merchant, categoryId, amount: amount || 0, currency, amountHKD,
      accountId, note: isLoan ? (categoryId === 'loan_in' ? '收回借出款項' : '借出款項') : '由 AI 一句話解析', rawText: t,
      splits: split.splits, splitType: split.splitType, participants: split.participants,
    };
  }

  return { parse, detectMerchant, detectCategory, detectCurrency, detectAmount, detectAccount, detectDate, detectSplit, detectPerson };
})();
