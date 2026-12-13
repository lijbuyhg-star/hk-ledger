# -*- coding: utf-8 -*-
"""
hk_verify9.py — AI 記帳「驗證層 + 香港粵語口語 + 第 5 個收入按鈕」大批回歸

做法：把 window.fetch 攔截（僅攔 AI 端點 chat/completions），
由測試注入「AI 的原始回應」（可為正常 JSON、港式口語結果、或刻意錯誤的欄位），
藉此端到端驗證 js/core/ai.js 的 sanitizeItem 驗證修正層、toItemList、extractJson，
以及 js/views/input.js 的五按鈕與入帳邏輯。
"""
import sys, json, datetime
from playwright.sync_api import sync_playwright

BASE = "http://localhost:8137"
TODAY = datetime.date.today().isoformat()
YEAR = datetime.date.today().year

PASS = 0; FAIL = 0; MSGS = []
def check(name, cond, extra=""):
    global PASS, FAIL
    if cond: PASS += 1; print(f"PASS  {name}")
    else: FAIL += 1; print(f"FAIL  {name}  {extra}"); MSGS.append(name)

def unlock(pg):
    pg.evaluate("""() => {
      document.body.classList.remove('auth-locked');
      ['authGate','lockScreen'].forEach(id => { const g=document.getElementById(id); if(g) g.remove(); });
    }""")

def ensure_account(pg):
    return pg.evaluate("""() => {
      const S = window.App.store;
      if (!S.accountsOf(S.get().activeLedgerId).length)
        S.addAccount({ name:'現金', currency:'HKD', balance:100000, ledgerId:S.get().activeLedgerId, type:'cash' });
      return S.accountsOf(S.get().activeLedgerId).length;
    }""")

def install_stub(pg):
    """攔截 AI 端點；__aiResp 為要回傳的 content 字串。其餘請求走原本 fetch。"""
    pg.evaluate("""() => {
      if (window.__stubInstalled) return;
      window.__stubInstalled = true;
      window.__origFetch = window.fetch.bind(window);
      window.__aiResp = '';
      window.__lastBody = null;
      window.__calls = 0;
      window.fetch = async (url, init) => {
        const u = String(url && url.url ? url.url : url);
        if (u.indexOf('chat/completions') >= 0) {
          window.__calls++;
          try { window.__lastBody = JSON.parse((init && init.body) || '{}'); } catch (e) {}
          const raw = window.__aiResp == null ? '' : window.__aiResp;
          return { ok:true, status:200,
            json: async () => ({ choices:[{ message:{ content: raw } }] }),
            text: async () => raw };
        }
        return window.__origFetch(url, init);
      };
      // 強制走本機直連（略過雲端代理），並備好金鑰
      window.App.supabase.isConfigured = () => false;
      window.App.ai.setKey('test-key');
    }""")

def parse(pg, payload, text="測試句子"):
    """payload：dict → 轉成 JSON 字串當作 AI 回應；str → 直接當作 AI 原始回應（可測非 JSON）"""
    raw = payload if isinstance(payload, str) else json.dumps(payload, ensure_ascii=False)
    return pg.evaluate("""async ([raw, text]) => {
      window.__aiResp = raw;
      const S = window.App.store;
      const accounts = S.accountsOf(S.get().activeLedgerId);
      try {
        const res = await window.App.ai.parseTransaction(text, { accounts, defaultCurrency:'HKD', text });
        return { ok:true, res };
      } catch (e) { return { ok:false, code:(e && e.code) || null, msg:(e && e.message) || String(e) }; }
    }""", [raw, text])

def item(amount, currency='HKD', direction='expense', categoryId='food',
         date=None, merchant='大家樂', confidence='high', **kw):
    d = { 'date': date or TODAY, 'merchant': merchant, 'person':'', 'direction': direction,
          'categoryId': categoryId, 'amount': amount, 'currency': currency,
          'accountId':'', 'note':'', 'confidence': confidence, 'splits': None }
    d.update(kw)
    return d

def one(pg, payload, text="測試"):
    r = parse(pg, payload, text)
    if not r.get("ok"): return None
    res = r["res"]
    return res[0] if res else None

with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={"width": 430, "height": 950})
    pg = ctx.new_page()
    pg.goto(BASE, wait_until="networkidle")
    unlock(pg); ensure_account(pg)
    install_stub(pg)

    # ══════════════════════════════════════════════════════════
    # A) 系統提示詞是否含香港粵語口語對照（回歸：確保 AI 被教會聽口語）
    # ══════════════════════════════════════════════════════════
    parse(pg, {"items":[item(22)]})
    sys_msg = pg.evaluate("() => (window.__lastBody && window.__lastBody.messages[0].content) || ''")
    for term in ['粵語口語', '舊水', '兩舊', '出糧', '花紅', '派息', '利是',
                 '代墊優先', '幫人畀', '找數', '借住', '代墊', 'income', 'person',
                 '必須同 direction 一致', '日圓', '人仔', '美刀', '台幣']:
        check(f"A.提示詞含「{term}」", term in sys_msg)
    check("A.輸出格式含 income", '"direction":"expense|income|lend|repay|borrow|collect"' in sys_msg)
    check("A.output currency 含 8 幣別", 'HKD|JPY|USD|CNY|TWD|EUR|GBP|KRW' in sys_msg)

    # ══════════════════════════════════════════════════════════
    # B) sanitizeItem 驗證修正層
    # ══════════════════════════════════════════════════════════
    # B1 金額：字串含千分位 → 數字
    it = one(pg, {"items":[item("1,280.5")]})
    check("B1 金額字串『1,280.5』→1280.5", it and it["amount"] == 1280.5, f"{it and it['amount']}")

    # B2 金額負數 → 0 並降信心
    it = one(pg, {"items":[item(-50)]})
    check("B2 負數金額→0", it and it["amount"] == 0, f"{it and it['amount']}")
    check("B2 負數金額→信心low", it and it["confidence"] == "low", f"{it and it['confidence']}")

    # B3 金額非數字 → 0
    it = one(pg, {"items":[item("abc")]})
    check("B3 金額『abc』→0", it and it["amount"] == 0, f"{it and it['amount']}")

    # B4 幣別別稱 / 亂填
    it = one(pg, {"items":[item(100, currency="蚊")]})
    check("B4 幣別「蚊」→HKD", it and it["currency"] == "HKD", f"{it and it['currency']}")
    it = one(pg, {"items":[item(100, currency="人仔")]})
    check("B4 幣別「人仔」→CNY", it and it["currency"] == "CNY", f"{it and it['currency']}")
    it = one(pg, {"items":[item(100, currency="US$")]})
    check("B4 幣別「US$」→USD", it and it["currency"] == "USD", f"{it and it['currency']}")
    it = one(pg, {"items":[item(100, currency="日圓")]})
    check("B4 幣別「日圓」→JPY", it and it["currency"] == "JPY", f"{it and it['currency']}")
    it = one(pg, {"items":[item(100, currency="xyz")]})
    check("B4 幣別亂填→HKD", it and it["currency"] == "HKD", f"{it and it['currency']}")
    check("B4 幣別亂填→信心low", it and it["confidence"] == "low", f"{it and it['confidence']}")
    it = one(pg, {"items":[item(100, currency="hkd")]})
    check("B4 幣別小寫hkd→HKD且不改信心", it and it["currency"] == "HKD" and it["confidence"] == "high", f"{it}")
    # 幣別折算：CNY 100 → 依當下匯率折算（匯率為即時抓取，故與程式同源比較）
    it = one(pg, {"items":[item(100, currency="人仔")]})
    exp_hkd = pg.evaluate("() => window.App.currency.toHKD(100, 'CNY')")
    check("B4 CNY100→amountHKD(依匯率)", it and abs(it["amountHKD"] - exp_hkd) < 0.01, f"{it and it['amountHKD']} vs {exp_hkd}")

    # B5 日期
    it = one(pg, {"items":[item(10, date="13/12/2026")]})
    check("B5 港式『13/12/2026』→2026-12-13", it and it["date"] == "2026-12-13", f"{it and it['date']}")
    it = one(pg, {"items":[item(10, date=f"11月20號")]})
    check(f"B5 『11月20號』→{YEAR}-11-20", it and it["date"] == f"{YEAR}-11-20", f"{it and it['date']}")
    it = one(pg, {"items":[item(10, date="亂寫一堆")]})
    check(f"B5 亂寫日期→今日{TODAY}", it and it["date"] == TODAY, f"{it and it['date']}")

    # B6 分類不存在（direction=expense）→ other_expense
    it = one(pg, {"items":[item(10, categoryId="nonexistent")]})
    check("B6 分類不存在→other_expense", it and it["categoryId"] == "other_expense", f"{it and it['categoryId']}")

    # B7 direction=lend 卻配 food → 校正為 loan_out
    it = one(pg, {"items":[item(500, direction="lend", categoryId="food", merchant="阿明")]})
    check("B7 lend配food→loan_out", it and it["categoryId"] == "loan_out", f"{it and it['categoryId']}")

    # B8 direction=expense 卻配 loan_out → other_expense
    it = one(pg, {"items":[item(500, direction="expense", categoryId="loan_out")]})
    check("B8 expense配loan_out→other_expense", it and it["categoryId"] == "other_expense", f"{it and it['categoryId']}")

    # B9 無 direction、分類 salary（收入）→ 由分類反推 income
    it = one(pg, {"items":[item(20000, direction="", categoryId="salary", merchant="公司")]})
    check("B9 無direction+salary→income", it and it["direction"] == "income", f"{it and it['direction']}")
    check("B9 salary 分類保留", it and it["categoryId"] == "salary", f"{it and it['categoryId']}")

    # B10 direction=income 卻配 loan_in → other_income
    it = one(pg, {"items":[item(100, direction="income", categoryId="loan_in")]})
    check("B10 income配loan_in→other_income", it and it["categoryId"] == "other_income", f"{it and it['categoryId']}")

    # B11 借貸缺 person，用 merchant 補
    it = one(pg, {"items":[item(300, direction="collect", categoryId="loan_in", merchant="陳太", person="")]})
    check("B11 借貸缺person→用merchant補", it and it["person"] == "陳太", f"{it and it['person']}")

    # B12 splits 格式錯誤 → 丟棄為 null
    it = one(pg, {"items":[item(100, splits="一人一半")]})
    check("B12 splits字串→null", it and it["splits"] is None, f"{it and it['splits']}")
    it = one(pg, {"items":[item(100, splits=[{"name":"","share":-5},{"name":"阿明","share":50}])]})
    check("B12 splits清洗（保留有效項）", it and isinstance(it["splits"], list) and len(it["splits"]) == 1 and it["splits"][0]["share"] == 50, f"{it and it['splits']}")
    it = one(pg, {"items":[item(100, splits=[{"name":"a","share":-1}])]})
    check("B12 splits全無效→null", it and it["splits"] is None, f"{it and it['splits']}")

    # B13 items 為單一物件（非陣列）
    r = parse(pg, {"items": item(88)})
    check("B13 items為物件→單筆", r.get("ok") and len(r["res"]) == 1 and r["res"][0]["amount"] == 88, f"{r}")

    # B14 單一物件（無 items 包裹）
    r = parse(pg, item(77))
    check("B14 單一物件→單筆", r.get("ok") and len(r["res"]) == 1 and r["res"][0]["amount"] == 77, f"{r}")

    # B15 頂層陣列
    r = parse(pg, [item(11), item(22)])
    check("B15 頂層陣列→兩筆", r.get("ok") and len(r["res"]) == 2, f"{r}")

    # B16 多筆不合併（港式：食飯100 跟住搭車20）
    r = parse(pg, {"items":[item(100, categoryId="food", merchant="茶餐廳"),
                            item(20, categoryId="transport", merchant="的士")]})
    check("B16 口語多筆拆兩筆", r.get("ok") and len(r["res"]) == 2 and r["res"][0]["amount"] == 100 and r["res"][1]["amount"] == 20, f"{r}")

    # ══════════════════════════════════════════════════════════
    # C) 異常回應（extractJson / toItemList）
    # ══════════════════════════════════════════════════════════
    r = parse(pg, {"items": None})
    check("C1 items=null→AI_007", (not r.get("ok")) and r.get("code") == "AI_007", f"{r}")
    r = parse(pg, "你好呀朋友，我唔係 JSON")
    check("C2 非JSON→AI_007", (not r.get("ok")) and r.get("code") == "AI_007", f"{r}")
    r = parse(pg, "123")
    check("C3 回應為純數字→不崩潰且報AI_007", (not r.get("ok")) and r.get("code") == "AI_007", f"{r}")
    r = parse(pg, "true")
    check("C4 回應為 true→不崩潰且報AI_007", (not r.get("ok")) and r.get("code") == "AI_007", f"{r}")
    # 用 ```json 包裹 + 尾隨逗號
    r = parse(pg, "```json\n{\"items\":[{\"date\":\"" + TODAY + "\",\"merchant\":\"X\",\"direction\":\"expense\",\"categoryId\":\"food\",\"amount\":9,\"currency\":\"HKD\",\"confidence\":\"high\",},],}\n```")
    check("C5 代碼區塊+尾隨逗號→可解析", r.get("ok") and r["res"][0]["amount"] == 9, f"{r}")

    # ══════════════════════════════════════════════════════════
    # D) UI：五個按鈕 + 收入入帳
    # ══════════════════════════════════════════════════════════
    income_payload = {"items":[
        item(20000, direction="income", categoryId="salary", merchant="公司", note="出糧"),
        item(30, direction="expense", categoryId="food", merchant="茶餐廳"),
    ]}
    pg.evaluate("() => window.__aiResp0 = null")
    pg.evaluate("([raw]) => { window.__aiResp = raw; }", [json.dumps(income_payload, ensure_ascii=False)])

    balance_before = pg.evaluate("() => window.App.store.accountHKD(window.App.store.accountsOf(window.App.store.get().activeLedgerId)[0])")
    tx_before = pg.evaluate("() => window.App.store.ledgerTransactions().length")

    pg.evaluate("() => window.App.router.go('input')")
    pg.wait_for_timeout(250)
    pg.fill("#aiText", "我今日出咗糧兩萬蚊，跟住食晏30蚊")
    pg.eval_on_selector("#aiParse", "el => el.click()")
    pg.wait_for_selector("#aiPreview button[data-act]", timeout=5000)

    acts = pg.evaluate("() => Array.from(document.querySelectorAll('#aiPreview button[data-act]')).map(b=>b.dataset.act)")
    check("D1 五個按鈕齊全", all(k in acts for k in ['expense','income','lend','borrow','collect']), f"{acts}")

    # 第一張卡（收入那筆）的推薦鈕應為 income（primary）
    first_card_income_primary = pg.evaluate("""() => {
      const card = document.querySelectorAll('#aiPreview .card.mt')[0];
      if (!card) return null;
      const b = card.querySelector('button[data-act="income"]');
      return b ? b.classList.contains('primary') : null;
    }""")
    check("D2 收入筆推薦『收入』按鈕(primary)", first_card_income_primary is True, f"{first_card_income_primary}")

    # 點「加入收入」
    pg.evaluate("""() => {
      const card = document.querySelectorAll('#aiPreview .card.mt')[0];
      card.querySelector('button[data-act="income"]').click();
    }""")
    pg.wait_for_timeout(250)

    tx = pg.evaluate("""() => {
      const S = window.App.store;
      const t = S.ledgerTransactions().slice(-1)[0];
      return t ? { type:t.type, cat:t.categoryId, amountHKD:t.amountHKD, merchant:t.merchant } : null;
    }""")
    check("D3 收入入帳：type=income", tx and tx["type"] == "income", f"{tx}")
    check("D3 收入入帳：分類屬收入(salary)", tx and tx["cat"] == "salary", f"{tx}")
    check("D3 收入入帳：金額 20000 HKD", tx and tx["amountHKD"] == 20000, f"{tx}")

    balance_after = pg.evaluate("() => window.App.store.accountHKD(window.App.store.accountsOf(window.App.store.get().activeLedgerId)[0])")
    check("D4 收入後帳戶餘額 +20000", abs(balance_after - (balance_before + 20000)) < 0.01, f"{balance_before}->{balance_after}")

    tx_after = pg.evaluate("() => window.App.store.ledgerTransactions().length")
    check("D4 交易數 +1", tx_after == tx_before + 1, f"{tx_before}->{tx_after}")

    added_txt = pg.evaluate("""() => {
      const card = document.querySelectorAll('#aiPreview .card.mt')[0];
      const n = card.querySelector('.notice');
      return n ? n.textContent : '';
    }""")
    check("D5 已加入卡片顯示『已加入：收入』", "已加入" in added_txt and "收入" in added_txt, f"{added_txt}")

    # 第二張卡（支出）點「加入支出」
    exp_primary = pg.evaluate("""() => {
      const card = document.querySelectorAll('#aiPreview .card.mt')[1];
      if (!card) return null;
      const b = card.querySelector('button[data-act="expense"]');
      return b ? b.classList.contains('primary') : null;
    }""")
    check("D6 支出筆推薦『支出』按鈕(primary)", exp_primary is True, f"{exp_primary}")
    pg.evaluate("""() => {
      const card = document.querySelectorAll('#aiPreview .card.mt')[1];
      card.querySelector('button[data-act="expense"]').click();
    }""")
    pg.wait_for_timeout(250)
    tx2 = pg.evaluate("""() => { const t = window.App.store.ledgerTransactions().slice(-1)[0];
      return t ? { type:t.type, cat:t.categoryId, amountHKD:t.amountHKD } : null; }""")
    check("D7 支出入帳：type=expense,food,30", tx2 and tx2["type"] == "expense" and tx2["cat"] == "food" and tx2["amountHKD"] == 30, f"{tx2}")

    b.close()

print(f"\nPASS={PASS} FAIL={FAIL}")
if MSGS:
    print("FAILED:", " | ".join(MSGS))
sys.exit(1 if FAIL else 0)
