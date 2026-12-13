# -*- coding: utf-8 -*-
import sys
from playwright.sync_api import sync_playwright

PASS = 0; FAIL = 0
def check(name, cond, extra=""):
    global PASS, FAIL
    if cond: PASS += 1; print(f"PASS  {name}")
    else: FAIL += 1; print(f"FAIL  {name}  {extra}")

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

with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={"width": 430, "height": 950})
    pg = ctx.new_page()
    pg.goto("http://localhost:5173", wait_until="networkidle")
    unlock(pg); ensure_account(pg)
    pg.evaluate("() => window.App.router.go('groups')")
    pg.wait_for_timeout(200)

    # 1) 新增人物
    pg.eval_on_selector("#lnAddPerson", "el => el.click()")
    pg.wait_for_timeout(150)
    check("新增人物→彈窗", pg.evaluate("() => !!document.getElementById('apName')"))
    pg.fill("#apName", "阿明")
    pg.eval_on_selector("#apSave", "el => el.click()")
    pg.wait_for_timeout(200)
    people = pg.evaluate("() => window.App.store.peopleOf().map(p => p.name)")
    check("人物名單已建立(阿明)", "阿明" in people, f"{people}")
    check("人物總覽顯示阿明", pg.evaluate("() => !!document.querySelector('#view [data-who=\\'阿明\\']')"))

    # 2) 借出 500（支出）→ 動作 lend
    pg.eval_on_selector('#view [data-act="lend"]', "el => el.click()")
    pg.wait_for_timeout(150)
    check("借出→開啟本頁彈窗", pg.evaluate("() => !!document.getElementById('lfWho') && window.App.router.current()==='groups'"))
    pg.fill("#lfWho", "阿明"); pg.fill("#lfAmount", "500")
    pg.eval_on_selector("#lfSave", "el => el.click()")
    pg.wait_for_timeout(200)

    # 3) 收回 200（收入）→ 動作 collect
    pg.eval_on_selector('#view [data-act="collect"]', "el => el.click()")
    pg.wait_for_timeout(150)
    pg.fill("#lfWho", "阿明"); pg.fill("#lfAmount", "200")
    pg.eval_on_selector("#lfSave", "el => el.click()")
    pg.wait_for_timeout(200)

    # 4) 借入 300（我向對方借錢＝收入）→ 動作 borrow
    pg.eval_on_selector('#view [data-act="borrow"]', "el => el.click()")
    pg.wait_for_timeout(150)
    pg.fill("#lfWho", "陳太"); pg.fill("#lfAmount", "300")
    pg.eval_on_selector("#lfSave", "el => el.click()")
    pg.wait_for_timeout(200)

    tx = pg.evaluate("""() => window.App.store.ledgerTransactions()
      .filter(t => t.categoryId==='loan_out'||t.categoryId==='loan_in')
      .map(t => ({a:t.loanAction, c:t.categoryId, ty:t.type, who:t.merchant, amt:t.amountHKD}))""")
    check("借出→loan_out 支出/lend", any(t["a"]=="lend" and t["c"]=="loan_out" and t["ty"]=="expense" and t["amt"]==500 for t in tx), f"{tx}")
    check("收回→loan_in 收入/collect", any(t["a"]=="collect" and t["c"]=="loan_in" and t["ty"]=="income" and t["amt"]==200 for t in tx), f"{tx}")
    check("借入→loan_in 收入/borrow", any(t["a"]=="borrow" and t["c"]=="loan_in" and t["ty"]=="income" and t["amt"]==300 for t in tx), f"{tx}")

    # 5) 依人分组 + 淨額
    nets = pg.evaluate("""() => {
      const out = {};
      document.querySelectorAll('#view [data-who]').forEach(b => {
        const t = b.textContent; const name = b.dataset.who;
        out[name] = t;
      });
      return out;
    }""")
    check("阿明淨額=300", "阿明" in nets and "300" in nets["阿明"].replace(",", ""), f"{nets.get('阿明') if hasattr(nets,'get') else nets}")
    check("陳太淨額=-300（我欠對方）", "陳太" in nets and "-300" in nets["陳太"].replace(",", ""), f"{nets}")

    # 6) 篩選：只顯示阿明
    pg.eval_on_selector('#view [data-who="阿明"]', "el => el.click()")
    pg.wait_for_timeout(200)
    names = pg.evaluate("() => Array.from(document.querySelectorAll('#view .card b')).map(b=>b.textContent)")
    check("篩選阿明→只剩阿明卡片", ("阿明" in names) and ("陳太" not in names), f"{names}")

    # 7) 分類管理：刪除預設分類 food
    pg.evaluate("() => window.App.ui.openCategoryManager()")
    pg.wait_for_timeout(200)
    check("分類管理列出預設分類", pg.evaluate("() => !!document.querySelector('[data-cd=\\'food\\']')"))
    pg.eval_on_selector("[data-cd='food']", "el => el.click()")
    pg.wait_for_timeout(150)
    pg.eval_on_selector("#cfOk", "el => el.click()")
    pg.wait_for_timeout(250)
    check("刪除後 food 不在 categoryMap", pg.evaluate("() => !('food' in window.App.data.categoryMap)"))
    check("removedCategories 含 food", pg.evaluate("() => window.App.store.removedCategories().includes('food')"))

    # 8) 持久化：重載後仍記得
    pg.reload(wait_until="networkidle"); unlock(pg)
    pg.wait_for_timeout(200)
    check("重載後 food 仍被刪除", pg.evaluate("() => !('food' in window.App.data.categoryMap)"))
    check("重載後人物仍在", pg.evaluate("() => window.App.store.peopleOf().some(p=>p.name==='阿明')"))

    # 9) 還原預設分類
    pg.evaluate("() => window.App.ui.openCategoryManager()")
    pg.wait_for_timeout(200)
    has_restore = pg.evaluate("() => !!document.querySelector('[data-cr=\\'food\\']')")
    check("分類管理有還原按鈕", has_restore)
    pg.eval_on_selector("[data-cr='food']", "el => el.click()")
    pg.wait_for_timeout(250)
    check("還原後 food 回來", pg.evaluate("() => 'food' in window.App.data.categoryMap && !window.App.store.removedCategories().includes('food')"))

    # 10) 新增自訂分類仍可
    n0 = pg.evaluate("() => window.App.store.customCategories().length")
    pg.evaluate("() => window.App.store.addCustomCategory({name:'咖啡', icon:'☕', type:'expense'})")
    n1 = pg.evaluate("() => window.App.store.customCategories().length")
    check("可新增自訂分類", n1 == n0 + 1, f"{n0}->{n1}")

    b.close()

print(f"\nPASS={PASS} FAIL={FAIL}")
sys.exit(1 if FAIL else 0)
