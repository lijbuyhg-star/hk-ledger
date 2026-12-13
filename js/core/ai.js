/* ============================================================
 * ai.js — NVIDIA NIM（OpenAI 相容）API 串接
 * 1)「AI 一句話記帳」：自然語言 → 結構化 JSON（附雲端解釋）
 * 2) 收據相片視覺辨識（NVIDIA VL 模型）
 * 3) 未來收支趨勢預測
 *
 * 呼叫路徑：
 *   - 已設定 Supabase → 經 Edge Function（ai）代理，金鑰留在雲端、避開瀏覽器 CORS（唯一正式路徑）。
 *   - 未設定 Supabase → 僅在 localhost 除錯時才允許直連（正式網域一律停用，避免金鑰外洩）。
 * 本模組「全部靠 AI 運算」，不再有任何本地規則引擎後備；AI 不可用時一律丟出錯誤代碼（AI_00X）。
 * ============================================================ */
window.App = window.App || {};
App.ai = (function () {
  function cfg() { return App.config.ai; }
  function key() { return (getOverride() || cfg().apiKey || '').trim(); }
  function getOverride() { try { return localStorage.getItem('hkfinance.aiKey') || ''; } catch (e) { return ''; } }
  function setKey(k) { try { localStorage.setItem('hkfinance.aiKey', k || ''); } catch (e) {} }

  /** 是否在本機開發環境（僅此環境允許直連 NVIDIA）*/
  function isLocal() { try { return /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname); } catch (e) { return false; } }

  /** AI 是否可用：經代理（Supabase 已設定），或本機除錯且備有金鑰 */
  function isReady() { return App.supabase.isConfigured() || (isLocal() && !!key()); }

  // 關閉「思考模式」，避免回應被推理過程佔滿而拖慢、空回
  const THINK_OFF = { thinking: false };

  // ── 錯誤代碼表：AI 無法使用時一律以此回報（並印到 console）────
  const CODES = {
    AI_001: '未設定雲端 AI 代理，且非本機環境，已停用直連（避免 API 金鑰外洩）',
    AI_002: '未設定 NVIDIA API 金鑰',
    AI_003: '雲端 AI 代理（Supabase Edge Function）呼叫失敗',
    AI_004: '雲端 AI 代理回應異常',
    AI_005: 'NVIDIA API 回傳錯誤',
    AI_006: '網路連線失敗，無法連上 AI',
    AI_007: 'AI 回應非 JSON，無法解析',
    AI_008: 'AI 未回傳預測結果',
    AI_009: '其他 AI 錯誤',
  };
  /** 錯誤碼 → 中文說明 */
  function errText(code) { return CODES[code] || CODES.AI_009; }
  /** 建立帶錯誤碼的 Error，並在 console 印出錯誤碼（方便行動裝置排查）*/
  function aiError(code, detail) {
    const msg = code + '（' + errText(code) + '）' + (detail ? '：' + detail : '');
    const err = new Error(msg);
    err.code = code;
    try { console.error('[ai] 錯誤代碼 ' + code + '：' + errText(code) + (detail ? '（' + detail + '）' : '')); } catch (e) {}
    return err;
  }
  /** AI 目前不可用時的原因代碼（可用則回 null）*/
  function unavailableCode() {
    if (App.supabase.isConfigured()) return null;   // 走代理，應可用
    return isLocal() ? 'AI_002' : 'AI_001';
  }

  // 輸出上限：多筆交易＋逐筆 explain 需要較多 token，太小會被截斷成「非 JSON」
  const MAX_TOKENS = 2500;

  // ── 驗證用常數：支援的幣別與款項性質（用途：修正 AI 輸出的邏輯錯誤）──
  const SUPPORTED_CUR = ['HKD', 'JPY', 'USD', 'CNY', 'TWD', 'EUR', 'GBP', 'KRW'];
  const CUR_ALIAS = {
    // 香港口語幣別別稱 → ISO 代碼
    '港幣': 'HKD', '香港': 'HKD', '蚊': 'HKD', 'HK$': 'HKD', '$': 'HKD',
    '人仔': 'CNY', '人民幣': 'CNY', 'RMB': 'CNY',
    '美金': 'USD', '美刀': 'USD', '美元': 'USD', 'US$': 'USD',
    '日圓': 'JPY', '日元': 'JPY', '円': 'JPY',
    '台幣': 'TWD', '新台幣': 'TWD',
    '歐羅': 'EUR', '歐元': 'EUR',
    '英鎊': 'GBP', '韓圜': 'KRW', '韓元': 'KRW',
  };
  // 款項性質：由「錢往哪邊走 + 是否借貸」決定
  const DIRECTIONS = ['expense', 'income', 'lend', 'repay', 'borrow', 'collect'];
  /** 某性質對應的「標準分類」（用於修正分類與方向矛盾）*/
  function categoryForDirection(dir) {
    if (dir === 'lend' || dir === 'repay') return 'loan_out';
    if (dir === 'borrow' || dir === 'collect') return 'loan_in';
    if (dir === 'income') return 'other_income';
    return 'other_expense';
  }
  /** 由分類反向推斷性質（AI 沒給 direction 時）*/
  function directionFromCategory(cat) {
    if (!cat) return 'expense';
    if (cat.id === 'loan_out') return 'lend';
    if (cat.id === 'loan_in') return 'collect';
    return cat.type === 'income' ? 'income' : 'expense';
  }
  /** 幣別正規化：別稱／小寫 → ISO；不支援 → HKD（回傳值一律為 SUPPORTED_CUR 之一）*/
  function normCurrency(v) {
    const s = String(v == null ? '' : v).trim();
    if (!s) return 'HKD';
    const up = s.toUpperCase();
    if (SUPPORTED_CUR.indexOf(up) >= 0) return up;
    return CUR_ALIAS[s] || CUR_ALIAS[up] || 'HKD';
  }

  async function callViaProxy(messages, asJson) {
    const c = App.supabase.getClient();
    if (!c) throw aiError('AI_003', 'Supabase 未設定，無法使用代理');
    const { data, error } = await c.functions.invoke(cfg().proxyFunction || 'ai', {
      body: { messages, json: !!asJson, max_tokens: MAX_TOKENS, temperature: 0.2 },
    });
    if (error) throw aiError('AI_003', error.message || '');
    if (!data || data.ok === false) throw aiError('AI_004', (data && data.error) || '');
    return data.text || '';
  }

  async function callDirect(messages, asJson) {
    const k = key();
    if (!k) throw aiError('AI_002');
    // asJson 時啟用 JSON 模式（response_format）；若模型不支援而回 400，再退回一般模式
    const doFetch = async (jsonMode) => {
      const body = {
        model: cfg().model,
        messages,
        temperature: 0.2,
        max_tokens: MAX_TOKENS,
        chat_template_kwargs: THINK_OFF,
      };
      if (jsonMode) body.response_format = { type: 'json_object' };
      try {
        return await fetch(cfg().endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + k },
          body: JSON.stringify(body),
        });
      } catch (e) {
        throw aiError('AI_006', (e && e.message) || '');
      }
    };
    let res = await doFetch(!!asJson);
    if (!res.ok && asJson && res.status === 400) res = await doFetch(false);
    if (!res.ok) {
      const t = await res.text();
      throw aiError('AI_005', 'HTTP ' + res.status + '：' + t.slice(0, 200));
    }
    const data = await res.json();
    const ch = data.choices && data.choices[0];
    return (ch && ch.message && ch.message.content) || '';
  }

  /** 依設定決定走代理或直連，取回純文字 */
  async function callApi(messages, asJson) {
    if (App.supabase.isConfigured()) return callViaProxy(messages, asJson);
    // 正式網域停用直連：前端不應持有 NVIDIA 金鑰，避免上線後外洩
    if (!isLocal()) throw aiError('AI_001');
    return callDirect(messages, asJson);
  }

  /** 嘗試 JSON.parse，失敗回 null */
  function tryParse(s) { try { return JSON.parse(s); } catch (e) { return null; } }
  /** 移除尾隨逗號（模型常見錯誤：{"a":1,}）*/
  function stripTrailingCommas(s) { return s.replace(/,\s*([}\]])/g, '$1'); }

  /** 從模型輸出擷取 JSON（容忍 ```json 包裹、前後多餘文字、尾隨逗號、頂層陣列）*/
  function extractJson(text) {
    if (text == null) return null;
    const s = String(text).trim();
    if (!s) return null;
    const cands = [s];
    const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence) cands.push(fence[1].trim());
    const ob = s.indexOf('{'), oe = s.lastIndexOf('}');
    if (ob >= 0 && oe > ob) cands.push(s.slice(ob, oe + 1));
    const ab = s.indexOf('['), ae = s.lastIndexOf(']');
    if (ab >= 0 && ae > ab) cands.push(s.slice(ab, ae + 1));
    for (const c of cands) {
      const r = tryParse(c) || tryParse(stripTrailingCommas(c));
      if (r) return r;
    }
    return null;
  }

  /** 呼叫 AI 並解析 JSON；失敗會記錄原始回應並自動重試一次，仍失敗回 null */
  async function callApiJson(messages) {
    let out = await callApi(messages, true);
    let obj = extractJson(out);
    if (obj) return obj;
    console.warn('[ai] 首次回應非 JSON，原始內容：', out);
    out = await callApi(messages.concat([
      { role: 'assistant', content: (out || '（空白回應）').slice(0, 1500) },
      { role: 'user', content: '你剛才的回覆不是有效 JSON。請「只」輸出純 JSON，不要任何解釋文字、不要 markdown 程式碼區塊，並確保所有引號與括號正確閉合。' },
    ]), true);
    obj = extractJson(out);
    if (obj) return obj;
    console.warn('[ai] 重試後仍非 JSON，原始內容：', out);
    return null;
  }

  /** 取出一或多筆交易物件：支援 {items:[…]}、單一 {items:{…}}、直接陣列、或單一物件 */
  function toItemList(obj) {
    if (!obj || typeof obj !== 'object') return [];   // 非物件（字串／數字／布林／null）→ 沒有有效項目
    if (Array.isArray(obj)) return obj.filter(Boolean);
    if (Array.isArray(obj.items)) return obj.items.filter(Boolean);
    if (obj.items && typeof obj.items === 'object') return [obj.items];
    if ('items' in obj) return [];   // items 存在但格式異常（null／字串／數字）→ 視為沒有有效項目
    return [obj];
  }

  function catList() {
    return App.data.categories.map(c => c.id + '(' + c.name + ')').join('、');
  }

  /** 今日日期（YYYY-MM-DD）：AI 未指定日期時一律以此為準 */
  function today() { return App.fmt.date(new Date()); }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  /** 把各種日期寫法統一為 YYYY-MM-DD；無法解析回空字串。
   *  支援：2026-12-13、2026/12/13、13/12/2026（港式日/月/年）、11月20日。 */
  function normDate(s) {
    if (!s) return '';
    const str = String(s).trim();
    const maxY = new Date().getFullYear() + 1;
    const ok = (y, mo, d) => (y >= 2000 && y <= maxY && mo >= 1 && mo <= 12 && d >= 1 && d <= 31)
      ? y + '-' + pad2(mo) + '-' + pad2(d) : '';
    let m = str.match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);          // 西元年在前
    if (m) return ok(+m[1], +m[2], +m[3]);
    m = str.match(/(\d{1,2})\D+(\d{1,2})\D+(\d{4})/);              // 日/月/西元年（港式）
    if (m) return ok(+m[3], +m[2], +m[1]);
    m = str.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*[日號]?/);          // 11月20日（本年）
    if (m) return ok(new Date().getFullYear(), +m[1], +m[2]);
    return '';
  }

  /**
   * 驗證並修正「單筆」AI 輸出，攔截常見邏輯錯誤：
   *  1) 金額非數字／負數／0        → 校正為 0 並降信心
   *  2) 幣別不支援（亂填／別稱）    → 正規化為 ISO；無法辨識則 HKD 並降信心
   *  3) 日期亂填／港式格式          → 統一 YYYY-MM-DD，無法解析用今日
   *  4) 分類不存在                  → 依 direction 給預設分類
   *  5) direction 與 categoryId 矛盾（最常見：lend 卻配 food、expense 卻配 loan_out）→ 以 direction 為準修正分類
   *  6) direction 缺失／非法        → 由分類反推
   *  7) 借貸卻沒有對象 person       → 以 merchant 補上
   *  8) splits 格式錯誤             → 丟棄或清洗為「[{name, share>0}]」
   * 只要有任一項被修正，該筆 confidence 一律降為 low（交由使用者核對）。
   */
  function sanitizeItem(o) {
    o = (o && typeof o === 'object') ? o : {};
    let fixed = false;

    // 1) 金額：僅接受有限正數
    let amount = (typeof o.amount === 'number') ? o.amount
      : parseFloat(String(o.amount == null ? '' : o.amount).replace(/[,，\s]/g, ''));
    if (!isFinite(amount) || amount < 0) { amount = 0; fixed = true; }
    amount = Math.round(amount * 100) / 100;

    // 2) 幣別
    const currency = normCurrency(o.currency);
    if (o.currency && String(o.currency).trim().toUpperCase() !== currency) fixed = true;

    // 3) 日期
    const date = normDate(o.date) || today();
    if (o.date && normDate(o.date) !== String(o.date).trim()) fixed = true;

    // 4) 分類是否存在
    const cat = o.categoryId ? App.data.categoryMap[o.categoryId] : null;
    if (o.categoryId && !cat) fixed = true;

    // 5) direction 合法性；缺失時由分類反推
    let dir = String(o.direction || '').trim().toLowerCase();
    if (DIRECTIONS.indexOf(dir) < 0) { dir = directionFromCategory(cat); fixed = true; }

    // 6) 分類必須與 direction 一致（核心防呆）
    let categoryId = o.categoryId;
    if (dir === 'expense') {
      if (!cat || cat.type !== 'expense' || cat.id === 'loan_out') { categoryId = 'other_expense'; fixed = true; }
    } else if (dir === 'income') {
      if (!cat || cat.type !== 'income' || cat.id === 'loan_in') { categoryId = 'other_income'; fixed = true; }
    } else {
      const want = categoryForDirection(dir);
      if (!cat || cat.id !== want) { categoryId = want; fixed = true; }
    }

    // 7) 借貸對象
    let person = o.person == null ? '' : String(o.person).trim();
    const isLoan = dir === 'lend' || dir === 'repay' || dir === 'borrow' || dir === 'collect';
    if (isLoan && !person && o.merchant) { person = String(o.merchant).trim(); fixed = true; }

    // 8) 拆帳
    let splits = null;
    if (Array.isArray(o.splits)) {
      const clean = o.splits
        .map(s => ({ name: String((s && s.name) || '').trim() || '成員', share: Number(s && s.share) }))
        .filter(s => isFinite(s.share) && s.share > 0);
      splits = clean.length ? clean : null;
      if (!splits) fixed = true;
    } else if (o.splits) {
      fixed = true;
    }

    return Object.assign({}, o, {
      amount, currency, date, categoryId, direction: dir, person, splits,
      confidence: fixed ? 'low' : (o.confidence === 'low' ? 'low' : 'high'),
    });
  }

  /** 把 AI 回傳的物件正規化為 staging 項目（先經 sanitizeItem 驗證修正）*/
  function normalize(obj, opts, source) {
    const accounts = (opts && opts.accounts) || [];
    const item = sanitizeItem(obj);
    let accountId = item.accountId;
    if (accountId && !accounts.some(a => a.id === accountId)) accountId = null;
    // 不再自動填入「第一個帳戶」：AI 未指定時一律留空，
    // 交由使用者在待驗證區自行選擇正確的扣款帳戶（避免誤填如「八達通」）。
    const splits = item.splits;
    return Object.assign({}, item, {
      source,
      rawText: (opts && opts.text) || '',
      accountId,
      currency: item.currency,
      amountHKD: App.currency.toHKD(item.amount, item.currency),
      splits,
      splitType: splits ? (splits.length === 2 ? 'half' : 'equal') : 'none',
    });
  }

  /**
   * 將句子解析為結構化帳務（一律使用 AI，無本地後備）。
   * 一句話可含多筆交易（例如「食飯 100，跟住搭車 20」），故一律回傳「陣列」，
   * 每筆各自帶 explain 與 direction（款項性質，供使用者一鍵歸類）。
   * AI 不可用時直接丟出錯誤代碼（AI_00X），不產生任何記錄。
   * @returns {Promise<Array<object>>} 解析項目陣列（至少一筆）
   */
  async function parseTransaction(text, opts) {
    opts = opts || {};
    const accounts = opts.accounts || [];
    const acctList = accounts.map(a => a.id + '(' + a.name + '/' + a.currency + '/餘額' + a.balance + ')').join('、');
    const sys =
      '你是一個香港記帳助手，熟悉香港人日常講的粵語口語、常用商戶與消費習慣。請把使用者的句子解析成 JSON，只輸出 JSON，不要多餘文字。\n' +
      '今天是 ' + today() + '。date 規則：只有使用者明確講出日期（如「琴晚／昨晚」「琴日／尋日」「前日／前天」「11月20號」「上星期五」）才換算成該日（「琴晚／昨晚」「琴日／尋日」＝昨日、「前日」＝前日）；沒提到日期時 date 一律填今日（' + today() + '），切勿自行亂填其他日期。\n' +
      '可選分類 id：' + catList() + '\n' +
      '可選帳戶：' + (acctList || '（尚無帳戶，accountId 填空字串）') + '\n' +
      '輸出格式（務必用 items 陣列）：{"items":[{"date":"YYYY-MM-DD","merchant":"商戶或對方","person":"借貸對象姓名或空字串","direction":"expense|income|lend|repay|borrow|collect","categoryId":"分類id","amount":數字,"currency":"HKD|JPY|USD|CNY|TWD|EUR|GBP|KRW","accountId":"帳戶id或空字串","note":"備註","confidence":"high|low","splits":[{"name":"姓名","share":數字}],"explain":"用一句繁體中文解釋你如何判讀這筆帳（含幣別與款項性質）"}]}\n' +
      '【最重要】一句話若包含多筆金額或多次收支，必須拆成多個 items，各筆金額不可相加、不可合併成一筆：\n' +
      '  - 例「食飯 100，跟住搭車 20」→ items 兩筆（100 與 20），不是一筆 120。\n' +
      '  - 句中以「跟住、然後、又、另外、同埋、之後、再、仲有」等分隔的動作，通常是不同的交易。\n' +
      'splits 欄位：只在多人共同分擔時填寫，否則為 null；但下面【平分／AA】情況請「拆成兩筆」，這兩筆的 splits 一律填 null。\n' +
      '【平分／AA（最常見，極重要）】當使用者「自己先付出一整筆共同消費的錢」，並同人平分／AA制／一人一半／各半／各自一半／夾錢／夾份／各 X 元時，一律拆成「兩筆」items（即使句中用字是「我俾錢／我先墊支／我代付／我刷卡」都一樣），不可只記一筆、亦不可把總額記成單一筆：\n' +
      '  - 第 1 筆：我應負擔的那份 → direction="expense"，categoryId 用該消費的實際分類（食飯 food、搭車／的士 transport、睇戲／玩樂 entertainment、購物 shopping、訂酒店／租住屋 rent、訂閱 subscription 等），amount = 總額 ÷ 人數。\n' +
      '  - 第 2 筆：對方應付返我嘅份 → direction="lend"，categoryId="loan_out"，person=對方姓名（如「阿明」），merchant 亦填對方姓名，amount = 對方的份額（總額 ÷ 人數）。\n' +
      '  - 兩筆金額相加須等於總額；這兩筆的 splits 均填 null。\n' +
      '  - 例：「我同阿明食迴轉壽司 300，我俾錢，平分」→ items 必須兩筆：{food, expense, amount:150} 與 {loan_out, lend, amount:150, person:"阿明"}。\n' +
      '  - 三人平分 300 → 第 1 筆我的 food 100，其餘兩人各一筆 lend 100（person 各自姓名）。\n' +
      '  - 例外：若句中沒有「一齊食／一齊用」的共同消費，純粹係「幫人畀晒錢」（我本身無份），請改用下面【代墊優先】只記一筆 lend。\n' +
      '【香港粵語口語對照（使用者日常都這樣講，務必聽得明）】\n' +
      '  金額：「X蚊」「X蚊雞」「X個大洋」＝X 元（如「22蚊」＝22）；「一舊水／一嚿水」＝100；「兩舊／三舊」＝200／300；「舊半」＝150；「廿二」＝22；「半毫／五毫」＝0.5；「幾錢／幾多錢」是在問價，不是金額。\n' +
      '  幣別別稱：「蚊」＝HKD；「人仔／人民幣」＝CNY；「美金／美刀／美元」＝USD；「日圓／日元／円」＝JPY；「台幣」＝TWD；「歐羅」＝EUR；「英鎊」＝GBP；「韓圜」＝KRW。未提及幣別時一律 HKD。\n' +
      '  日常支出：「食飯／飲茶／食晏／下午茶／打邊爐／燒嘢食／掃街」＝food（餐飲）；「買」＋即飲即食的飲品食物（一杯奶茶／手搖飲品／雪糕／早餐／咖啡飲品）亦屬 food（餐飲），但「買」原材料或包裝貨（咖啡豆／茶葉／一箱水）屬 shopping／groceries；「買餸／超市／街市／百佳／惠康」＝groceries；「搭車／搭地鐵／搭的士／打的／巴士／小巴／叮叮／電車／過海／入油／加油／泊車／停車場／隧道費／過路費／租車／纜車／渡輪／船費／高鐵／機場快綫／Uber／八達通增值」＝transport；「交租／俾租」＝rent；「水費／電費／煤氣／管理費」＝utilities；「電話費／上網費／寬頻」＝telecom；「買衫／買嘢／淘寶／網購」＝shopping；「睇醫生／睇牙／買藥／診所」＝health；「睇戲／睇波／睇球賽／唱K／卡拉OK／戲院／演唱會／音樂會／舞台劇／展覽／動漫展／書展／花展／主題樂園／遊樂場／保齡球／桌球／飛鏢／夾公仔／密室逃脫／卡丁車／VR體驗／溜冰／賽馬／温泉／行山／露營／釣魚／划艇／麻雀／攀石／射箭／高爾夫」＝entertainment；「做gym／健身／瑜伽」＝fitness；「交學費／補習」＝education；「買保險／供保險」＝insurance；「訂閱／月費（Netflix、Spotify）」＝subscription。\n' +
      '  收入：「出糧／出人工／份糧／月薪」＝salary；「花紅／年終獎金／bonus」＝bonus；「派息／收息／股息」＝interest；「收利是／𢭃利是／收禮物／收人情」＝gift_in；「收租／其他進帳」＝other_income。以上 direction 一律 income。\n' +
      '  借貸（最易搞錯，務必看清銀碼往哪邊走）：「我借錢俾人／借住俾你／借／墊住／幫佢畀住先／我出住先／賒住」＝銀由我付出 → lend（loan_out）；「佢還錢畀我／畀返錢我／還返我／找數俾我／收回借款」＝銀流入我 → collect（loan_in）；「我還錢／還債／找數／還返俾人」＝銀由我付出 → repay（loan_out）；「我問人借／借咗錢／借我／借住先」＝銀流入我 → borrow（loan_in）。\n' +
      '  「找數／埋單」一般指自己結帳付款＝一般支出，除非句中明確是替人墊付或還錢。\n' +
      '  【代墊優先】只要句中出現「幫…畀／幫住畀／幫佢畀／幫人畀／幫我墊／代墊／墊支／墊住／出住先」等「我代別人付款」語意，該筆一律 categoryId 用 loan_out（lend）。此時即使句中也出現餐廳、商店或任何消費字眼（例如「幫人畀元氣壽司」的「食／壽司」），絕不可套用 food 等消費分類——使用者只是「幫人畀錢」，並非自己消費。商戶／地點（如「元氣壽司」）填入 merchant，note 寫「代墊」。但若句中同時出現「一齊食／一齊用」同「平分／AA／一人一半／各 X 元」等共同分擔字眼（代表我本身都有份），應改用上面【平分／AA】規則拆成「我的 expense + 對方 lend」兩筆，切勿整筆當作代墊。\n' +
      '  - 同一句可能同時含「我幫人代墊 X」與「佢還我 Y」：請拆成兩筆，一筆 lend（loan_out）、一筆 collect（loan_in），不可相加或互相抵銷。\n' +
      '【direction 欄位】每筆都要填，代表這筆錢的性質（使用者會據此一鍵歸類，務必準確）：\n' +
      '  - expense：我自己的一般消費（食飯、搭車、購物、繳費等），錢由我付出且非借貸。\n' +
      '  - income：我的非借貸收入（薪金、花紅、利息、利是、收租等），錢流入我。\n' +
      '  - lend：我借錢／代墊給別人（錢由我付出，對方因此欠我）。\n' +
      '  - repay：我還錢／還債給別人（錢由我付出，我欠對方減少）。\n' +
      '  - borrow：我向別人借錢（錢流入我，我欠對方）。\n' +
      '  - collect：別人還錢給我／我收回借款（錢流入我，對方欠我減少）。\n' +
      '  - person 欄位填「借貸對象的姓名」（例如阿明、陳太）；非借貸情境填空字串。merchant 借貸時填對方姓名或商戶，非借貸時填商戶。\n' +
      '留意 categoryId 必須同 direction 一致：lend／repay 用 loan_out，borrow／collect 用 loan_in，income 用收入類分類，expense 用支出類分類。\n' +
      '若無法判斷某欄位，填合理預設並把該筆的 confidence 設為 low。';

    try {
      const obj = await callApiJson([
        { role: 'system', content: sys },
        { role: 'user', content: '使用者句子：' + text },
      ]);
      if (!obj) throw aiError('AI_007');
      const list = toItemList(obj);
      if (!list.length) throw aiError('AI_007', '回應沒有交易項目');
      return list.map(o => normalize(o, opts, 'AI 一句話 (NVIDIA)'));
    } catch (e) {
      // 全部靠 AI：不可用時直接丟出錯誤代碼，不產生任何記錄（不退回本地引擎）
      if (!e.code) e.code = 'AI_009';
      console.warn('[ai] 解析失敗：' + e.message);
      throw e;
    }
  }

  /**
   * 用 NVIDIA VL 模型辨識收據 / 發票相片 → 單筆結構化帳務。
   * 若視覺辨識失敗（介面／連線問題），改用 OCR 抽出圖片文字，再把文字交給 AI 判讀。
   * @param {string} base64 不含 data: 前綴的 base64
   * @param {string} mimeType 例：image/jpeg
   */
  async function parseReceiptImage(base64, mimeType, opts) {
    opts = opts || {};
    const accounts = opts.accounts || [];
    const acctList = accounts.map(a => a.id + '(' + a.name + '/' + a.currency + ')').join('、');
    const text =
      '你是一個香港單據（收據／發票）辨識助手。請閱讀圖片中的收據，抽取「單一筆」最主要的消費，解析成 JSON 並只輸出 JSON。\n' +
      '今天是 ' + today() + '。若單據上清楚印有日期，採用該日期；若看不清或沒有日期，date 必須填今日（' + today() + '），切勿亂填其他日期。\n' +
      '可選分類 id：' + catList() + '\n' +
      '可選帳戶：' + (acctList || '（尚無帳戶，accountId 填空字串）') + '\n' +
      '欄位：{"date":"YYYY-MM-DD","merchant":"商戶名稱","categoryId":"分類id","amount":數字,"currency":"HKD|JPY|USD|CNY","accountId":"帳戶id或空字串","note":"備註","confidence":"high|low","explain":"一句話說明你從圖片看到什麼（商戶、金額、日期）"}。\n' +
      '金額或日期看不清時，把 confidence 設為 low。';
    try {
      const obj = await callApiJson([{
        role: 'user',
        content: [
          { type: 'text', text },
          { type: 'image_url', image_url: { url: 'data:' + mimeType + ';base64,' + base64 } },
        ],
      }]);
      if (!obj) throw aiError('AI_007');
      return normalize(obj, opts, '相片辨識 (NVIDIA VL)');
    } catch (e) {
      // 影像辨識失敗 → 先用 OCR 抽出圖片上的文字，再交給 AI 判斷帳單金額
      let ocrText = '';
      try { ocrText = await ocrImage(base64, mimeType); } catch (e2) { ocrText = ''; }
      if (!ocrText || !ocrText.trim()) throw e;
      const parsedList = await parseTransaction(
        '以下是一張收據用 OCR 抽出的文字，請判斷這是什麼帳單、商戶、金額（多少錢）、幣別與日期：\n' + ocrText,
        Object.assign({}, opts, { text: ocrText }));
      const parsed = Array.isArray(parsedList) ? parsedList[0] : parsedList;
      parsed.source = '相片 OCR + AI';
      parsed.rawText = ocrText;
      parsed.explain = (parsed.explain ? parsed.explain + '　' : '') + '（視覺辨識失敗，已改用 OCR 抽出圖片文字後判讀）';
      return parsed;
    }
  }

  // ── OCR 後備：動態載入 tesseract.js，抽出圖片文字 ────────────
  let _tessPromise = null;
  function loadTesseract() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    if (_tessPromise) return _tessPromise;
    _tessPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.0/dist/tesseract.min.js';
      s.onload = () => (window.Tesseract ? resolve(window.Tesseract) : reject(new Error('OCR 引擎載入失敗')));
      s.onerror = () => { _tessPromise = null; reject(new Error('OCR 引擎載入失敗（可能離線）')); };
      document.head.appendChild(s);
    });
    return _tessPromise;
  }
  async function ocrImage(base64, mimeType) {
    const T = await loadTesseract();
    const dataUrl = 'data:' + mimeType + ';base64,' + base64;
    const res = await T.recognize(dataUrl, 'eng+chi_tra');
    return (res && res.data && res.data.text) || '';
  }

  /** 連線測試：回傳 { ok, message } */
  async function test() {
    try {
      const out = await callApi([{ role: 'user', content: '只回覆兩個字：OK' }], false);
      return { ok: true, message: out.slice(0, 200) };
    } catch (e) {
      return { ok: false, message: e.message };
    }
  }

  /** 未來收支趨勢預測：依歷史月度收支回傳 { forecast:[{month,income,expense}], summary } */
  async function forecast(historyText) {
    const sys =
      '你是一個香港個人理財趨勢預測模型。以下是使用者過去各月份的收支（單位 HKD）：\n' +
      historyText + '\n\n' +
      '請綜合趨勢（例如固定薪資、季節性支出、近期升跌）預測接下來 3 個月的收入與支出。\n' +
      '只輸出 JSON，不要多餘文字，格式：\n' +
      '{"forecast":[{"month":"YYYY-MM","income":數字,"expense":數字}],"summary":"一句話中文總結與節流建議"}';
    const obj = await callApiJson([{ role: 'user', content: sys }]);
    if (!obj) throw aiError('AI_007');
    const fc = Array.isArray(obj.forecast) ? obj.forecast : [];
    if (!fc.length) throw aiError('AI_008');
    return obj;
  }

  /**
   * AI 財務助手對話：messages 為 [{ role:'user'|'assistant', content }]；
   * contextText 為目前帳本的財務摘要，作為系統提示的上下文。
   * 回傳純文字（自然語言）回覆。
   */
  async function chat(messages, contextText) {
    const sys =
      '你是一個香港個人理財助手，熟悉香港的消費與生活方式（八達通、PayMe、強積金等）。\n' +
      '以下是使用者目前帳本的財務摘要（金額單位 HKD）：\n' + (contextText || '（暫無資料）') + '\n' +
      '重要規則：摘要中的收支已包含群組墊支／還款。使用者「代墊出去」的錢屬於支出（他曾實際付款，需計入花費）；「別人還錢給他、收回借出的錢」屬於收入；尚未收回的應收帳款只是一項資產，不可當作收入。\n' +
      '請用香港繁體中文、語氣親切、簡潔具體地回答，並在合適時給出可行的節流或理財建議。\n' +
      '直接以自然語言回答，不要輸出 JSON；可用簡短要點（每點一行，以「・」開頭）。';
    return callApi([{ role: 'system', content: sys }].concat(messages || []), false);
  }

  return { parseTransaction, parseReceiptImage, forecast, chat, test, isReady, setKey, getOverride, key, errText, err: aiError, unavailableCode, CODES };
})();
