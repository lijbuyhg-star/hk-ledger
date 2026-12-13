-- ============================================================================
--  HK Ledger · Supabase (PostgreSQL) Schema
--  專案：https://supabase.com/dashboard/org/zcocghcnrdmunxoqymuw
--  用法：Supabase Dashboard → SQL Editor → New query → 貼上全文 → Run
--  內容：資料表 / 約束 / 索引 / RLS 權限 / 觸發器 / 分類種子（不含任何測試資料）
-- ============================================================================

create extension if not exists pgcrypto;

-- ────────────────────────────────────────────────────────────
-- 1. 使用者檔案（對應 auth.users）
-- ────────────────────────────────────────────────────────────
create table if not exists public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  created_at  timestamptz not null default now()
);

-- ────────────────────────────────────────────────────────────
-- 2. 帳本（多帳本切換：個人日常 / 旅行 / 合租 …）
-- ────────────────────────────────────────────────────────────
create table if not exists public.ledgers (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users(id) on delete cascade,
  name          text not null,
  icon          text default '📁',
  type          text not null default 'daily' check (type in ('daily','travel','shared')),
  base_currency text not null default 'HKD',
  created_at    timestamptz not null default now()
);
create index if not exists idx_ledgers_user on public.ledgers(user_id);

-- ────────────────────────────────────────────────────────────
-- 3. 帳戶（分組：bank / credit / ewallet / cash / foreign）
-- ────────────────────────────────────────────────────────────
create table if not exists public.accounts (
  id              uuid primary key default gen_random_uuid(),
  ledger_id       uuid not null references public.ledgers(id) on delete cascade,
  name            text not null,
  acct_group      text not null default 'bank' check (acct_group in ('bank','credit','ewallet','cash','foreign')),
  institution     text,
  currency        text not null default 'HKD',
  balance         numeric(16,2) not null default 0,
  historical_rate numeric(16,6) not null default 1,   -- 歷史成本匯率（1 外幣 = ? HKD）
  created_at      timestamptz not null default now()
);
create index if not exists idx_accounts_ledger on public.accounts(ledger_id);

-- ────────────────────────────────────────────────────────────
-- 4. 分類（全域種子，含香港常用圖示）
-- ────────────────────────────────────────────────────────────
create table if not exists public.categories (
  id    text primary key,
  name  text not null,
  icon  text,
  type  text not null check (type in ('expense','income')),
  color text
);

-- ────────────────────────────────────────────────────────────
-- 5. 交易（正式入帳紀錄）
-- ────────────────────────────────────────────────────────────
create table if not exists public.transactions (
  id          uuid primary key default gen_random_uuid(),
  ledger_id   uuid not null references public.ledgers(id) on delete cascade,
  account_id  uuid references public.accounts(id) on delete set null,
  category_id text references public.categories(id),
  merchant    text,
  amount      numeric(16,2) not null,                 -- 原幣金額
  currency    text not null default 'HKD',
  amount_hkd  numeric(16,2) not null,                 -- 折算港幣
  date        date not null default current_date,
  note        text,
  type        text not null default 'expense' check (type in ('expense','income','transfer')),
  source      text default 'manual',
  splits      jsonb,                                  -- [{name, share}]
  created_at  timestamptz not null default now()
);
create index if not exists idx_tx_ledger_date on public.transactions(ledger_id, date desc);
create index if not exists idx_tx_category on public.transactions(category_id);

-- ────────────────────────────────────────────────────────────
-- 6. 待手動驗證區（AI / CSV / 收據 產生的暫存帳務）
-- ────────────────────────────────────────────────────────────
create table if not exists public.staging_items (
  id          uuid primary key default gen_random_uuid(),
  ledger_id   uuid not null references public.ledgers(id) on delete cascade,
  account_id  uuid references public.accounts(id) on delete set null,
  category_id text references public.categories(id),
  source      text,                                   -- AI 一句話 / CSV 匯入 / 模擬收據
  confidence  text default 'high' check (confidence in ('high','low')),
  merchant    text,
  amount      numeric(16,2) not null,
  currency    text not null default 'HKD',
  amount_hkd  numeric(16,2) not null,
  date        date not null default current_date,
  note        text,
  raw_text    text,                                   -- 原始輸入 / OCR 文字
  ai_explain  text,                                   -- AI 的判讀解釋（前端顯示）
  splits      jsonb,
  created_at  timestamptz not null default now()
);
-- 若資料表已存在（舊版），補上 AI 解釋欄位
alter table public.staging_items add column if not exists ai_explain text;
create index if not exists idx_staging_ledger on public.staging_items(ledger_id, created_at desc);

-- ────────────────────────────────────────────────────────────
-- 7. 預算（每帳本一列：總預算 + 分類預算 JSON）
-- ────────────────────────────────────────────────────────────
create table if not exists public.budgets (
  ledger_id  uuid primary key references public.ledgers(id) on delete cascade,
  total      numeric(16,2) not null default 0,
  categories jsonb not null default '{}'::jsonb,      -- { "food": 4200, ... }
  updated_at timestamptz not null default now()
);

-- ────────────────────────────────────────────────────────────
-- 8. 存錢目標
-- ────────────────────────────────────────────────────────────
create table if not exists public.savings_goals (
  id         uuid primary key default gen_random_uuid(),
  ledger_id  uuid not null references public.ledgers(id) on delete cascade,
  name       text not null,
  icon       text default '🎯',
  target     numeric(16,2) not null default 0,
  saved      numeric(16,2) not null default 0,
  deadline   date
);
create index if not exists idx_goals_ledger on public.savings_goals(ledger_id);

-- ────────────────────────────────────────────────────────────
-- 9. 群組 / 成員 / 墊支紀錄（清算用）
-- ────────────────────────────────────────────────────────────
create table if not exists public.groups (
  id        uuid primary key default gen_random_uuid(),
  ledger_id uuid not null references public.ledgers(id) on delete cascade,
  name      text not null
);
create table if not exists public.group_members (
  id       uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  name     text not null
);
create table if not exists public.group_entries (
  id          uuid primary key default gen_random_uuid(),
  group_id    uuid not null references public.groups(id) on delete cascade,
  date        date not null default current_date,
  description text,
  payer_id    uuid references public.group_members(id) on delete set null,
  amount_hkd  numeric(16,2) not null,
  shares      jsonb not null default '{}'::jsonb       -- { member_id: 分擔額 }
);
create index if not exists idx_gentries_group on public.group_entries(group_id);

-- ────────────────────────────────────────────────────────────
-- 10. 帳戶轉帳（兩個帳戶之間移動資金，不計入收入／支出）
-- ────────────────────────────────────────────────────────────
create table if not exists public.transfers (
  id              uuid primary key default gen_random_uuid(),
  ledger_id       uuid not null references public.ledgers(id) on delete cascade,
  from_account_id uuid references public.accounts(id) on delete set null,
  to_account_id   uuid references public.accounts(id) on delete set null,
  amount          numeric(16,2) not null,               -- 轉帳原幣金額
  currency        text not null default 'HKD',
  amount_hkd      numeric(16,2) not null,               -- 折算港幣
  date            date not null default current_date,
  note            text,
  created_at      timestamptz not null default now()
);
create index if not exists idx_transfers_ledger on public.transfers(ledger_id, date desc);

-- ============================================================================
--  RLS 權限：所有資料以「帳本擁有者」為界，僅本人可讀寫
-- ============================================================================
alter table public.profiles       enable row level security;
alter table public.ledgers        enable row level security;
alter table public.accounts       enable row level security;
alter table public.categories     enable row level security;
alter table public.transactions   enable row level security;
alter table public.staging_items  enable row level security;
alter table public.budgets        enable row level security;
alter table public.savings_goals  enable row level security;
alter table public.groups         enable row level security;
alter table public.group_members  enable row level security;
alter table public.group_entries  enable row level security;
alter table public.transfers      enable row level security;

-- profiles：本人
drop policy if exists "own profile" on public.profiles;
create policy "own profile" on public.profiles
  for all using (auth.uid() = id) with check (auth.uid() = id);

-- ledgers：本人擁有
drop policy if exists "own ledgers" on public.ledgers;
create policy "own ledgers" on public.ledgers
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- categories：所有人可讀（全域字典）
drop policy if exists "read categories" on public.categories;
create policy "read categories" on public.categories for select using (true);

-- 以帳本擁有者判斷的共用巨集（逐表建立）
do $$
declare t text;
begin
  foreach t in array array['accounts','transactions','staging_items','budgets','savings_goals','groups','transfers'] loop
    execute format('drop policy if exists "own %1$s" on public.%1$s;', t);
    execute format($f$
      create policy "own %1$s" on public.%1$s for all
      using (exists (select 1 from public.ledgers l where l.id = %1$s.ledger_id and l.user_id = auth.uid()))
      with check (exists (select 1 from public.ledgers l where l.id = %1$s.ledger_id and l.user_id = auth.uid()));
    $f$, t);
  end loop;
end $$;

drop policy if exists "own group_members" on public.group_members;
create policy "own group_members" on public.group_members for all
  using (exists (select 1 from public.groups g join public.ledgers l on l.id=g.ledger_id where g.id=group_members.group_id and l.user_id=auth.uid()))
  with check (exists (select 1 from public.groups g join public.ledgers l on l.id=g.ledger_id where g.id=group_members.group_id and l.user_id=auth.uid()));

drop policy if exists "own group_entries" on public.group_entries;
create policy "own group_entries" on public.group_entries for all
  using (exists (select 1 from public.groups g join public.ledgers l on l.id=g.ledger_id where g.id=group_entries.group_id and l.user_id=auth.uid()))
  with check (exists (select 1 from public.groups g join public.ledgers l on l.id=g.ledger_id where g.id=group_entries.group_id and l.user_id=auth.uid()));

-- ============================================================================
--  觸發器：註冊新使用者時自動建立 profile
-- ============================================================================
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer as $$
begin
  insert into public.profiles (id, display_name) values (new.id, new.email);
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ============================================================================
--  分類種子資料
-- ============================================================================
insert into public.categories (id, name, icon, type, color) values
 ('food','餐飲','🍜','expense','#f97316'),
 ('groceries','超市買餸','🛒','expense','#84cc16'),
 ('transport','交通','🚇','expense','#0ea5e9'),
 ('shopping','購物','🛍️','expense','#ec4899'),
 ('rent','租金/住屋','🏠','expense','#8b5cf6'),
 ('utilities','水電煤','💡','expense','#eab308'),
 ('telecom','電訊上網','📱','expense','#14b8a6'),
 ('subscription','訂閱服務','🔁','expense','#a855f7'),
 ('entertainment','娛樂','🎬','expense','#f43f5e'),
 ('health','醫療健康','💊','expense','#22c55e'),
 ('travel','旅行','✈️','expense','#06b6d4'),
 ('education','教育','📚','expense','#3b82f6'),
 ('insurance','保險','🛡️','expense','#64748b'),
 ('fitness','運動健身','🏋️','expense','#ef4444'),
 ('pets','寵物','🐾','expense','#d946ef'),
 ('other_expense','其他支出','💸','expense','#94a3b8'),
 ('salary','薪金','💼','income','#16a34a'),
 ('bonus','獎金/花紅','🎉','income','#65a30d'),
 ('interest','利息/股息','📈','income','#0891b2'),
 ('gift_in','收到款項','🧧','income','#dc2626'),
 ('loan_in','收回借出','🔄','income','#7c3aed'),
 ('other_income','其他收入','🪙','income','#0d9488')
on conflict (id) do nothing;

-- ============================================================================
--  方便的檢視：全資產港幣總淨資產（供前端 RPC/查詢）
-- ============================================================================
create or replace view public.v_account_hkd as
select a.id, a.ledger_id, a.name, a.currency, a.balance,
       a.historical_rate,
       (a.balance * a.historical_rate) as historical_hkd
from public.accounts a;

-- ============================================================================
--  11. 長期記憶：本機專屬資料（垃圾桶 / 借錢清單人物 / 自訂分類）
--      以單列 JSON 跟隨帳號長期保存於雲端，即使重置網站 / 清瀏覽器 / 換裝置
--      亦不會流失（前端 core/sync.js 之 app_state 對應）。
-- ============================================================================
create table if not exists public.app_state (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.app_state enable row level security;
drop policy if exists "own app_state" on public.app_state;
create policy "own app_state" on public.app_state
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- 自訂分類（c_xxxx）存於 app_state，不會寫入全域 categories 表；
-- 故放寬交易 / 待驗證項目的分類外鍵，避免自訂分類導致整批寫入失敗（資料全部存唔到）。
alter table public.transactions  drop constraint if exists transactions_category_id_fkey;
alter table public.staging_items drop constraint if exists staging_items_category_id_fkey;

-- 完成。所有資料表皆為空白，登入後由使用者自行建立帳本 / 帳戶 / 交易。
