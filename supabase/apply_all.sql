-- E플러스마트 BI: 새 프로젝트용. 대시보드 SQL Editor 에 전체 붙여넣고 Run (자동 생성: supabase/migrations/*.sql 합본)

-- >>> 20261216000001_schema.sql
-- =====================================================================
-- E플러스마트 BI · 1단계 스키마 (자금·정산·원가). 날씨·인구 등 외부데이터는 2단계에서 추가
-- 모든 금액 단위: 원(KRW, bigint). 날짜·시각: 한국 현지시각(KST) 기준 timestamp.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. 마스터 / 코드 테이블
-- ---------------------------------------------------------------------
create table public.stores (
  code         text primary key,                 -- PN(평내) HP(호평) TG(퇴계원) HQ(본사)
  name         text not null,
  store_type   text not null check (store_type in ('store', 'hq')),
  biz_no       text,                              -- 가상 사업자번호 (000- 접두)
  address      text,
  area_pyeong  numeric(6,1),
  opened_on    date,
  sort_order   int not null default 0
);
comment on table public.stores is '지점 마스터 (본사 포함)';

create table public.account_categories (
  code        text primary key,
  name        text not null,
  grp         text not null check (grp in ('revenue','cogs','opex','non_operating','tax','transfer','other')),
  flow        text not null check (flow in ('in','out','both')),
  sort_order  int not null default 0
);
comment on table public.account_categories is '통장 거래 분류(계정) 코드';

create table public.pos_categories (
  code        text primary key,                  -- produce, meat, seafood, grocery, deli, household
  name        text not null,
  sort_order  int not null default 0
);
comment on table public.pos_categories is 'POS 대분류';

create table public.card_companies (
  code             text primary key,             -- SH, KB, SS, HD, LT, HN, WR, BC
  name             text not null,
  deposit_label    text not null,                -- 통장 적요에 찍히는 이름
  settle_lag_days  int  not null check (settle_lag_days between 1 and 7)  -- 승인일 → 입금 영업일 수
);

create table public.holidays (
  holiday_date     date primary key,
  name             text not null,
  is_store_closed  boolean not null default false   -- 매장 휴무 여부 (설·추석 당일)
);
comment on table public.holidays is '공휴일 (은행 영업일 계산 및 매장 휴무)';

create table public.bank_accounts (
  id               int primary key,
  store_code       text not null references public.stores(code),
  bank_name        text not null,
  account_no       text not null unique,         -- 가상 계좌번호 (999- 접두)
  alias            text not null,
  purpose          text not null check (purpose in ('sales_in','purchase_out','payroll','hq_main','tax')),
  opening_date     date not null,
  opening_balance  bigint not null,
  min_balance      bigint not null default 0      -- 자금 경보 기준 잔액
);
comment on table public.bank_accounts is '사업용 계좌 마스터';

create table public.vendors (
  id              int primary key,
  name            text not null,                 -- 세금계산서상 상호
  bank_label      text not null,                 -- 출금 시 통장에 찍히는 이름 (약칭·대표자명)
  biz_no          text not null,
  category        text not null references public.pos_categories(code),
  tax_type        text not null check (tax_type in ('taxable','exempt')),
  payment_cycle   text not null check (payment_cycle in ('weekly','semimonthly','monthly')),
  payment_day     int,                           -- monthly: 지급일(일), weekly: 요일(0=월)
  is_active       boolean not null default true
);
comment on table public.vendors is '매입처 마스터';

create table public.card_fee_contracts (
  id              int primary key,
  store_code      text not null references public.stores(code),
  card_company    text not null references public.card_companies(code),
  fee_rate        numeric(6,5) not null,         -- 0.01900 = 1.9%
  effective_from  date not null,
  unique (store_code, card_company, effective_from)
);
comment on table public.card_fee_contracts is '가맹점 카드 수수료 계약률';

create table public.fixed_costs (
  id             int primary key,
  store_code     text not null references public.stores(code),
  name           text not null,
  category_code  text not null references public.account_categories(code),
  counterparty   text not null,                  -- 통장 적요명
  amount         bigint not null,                -- 기준 금액 (변동비는 평균)
  pay_day        int not null check (pay_day between 1 and 31),
  account_id     int not null references public.bank_accounts(id),
  is_variable    boolean not null default false
);
comment on table public.fixed_costs is '고정비 목록 (기준정보)';

create table public.classification_rules (
  id             serial primary key,
  priority       int not null default 100,       -- 작을수록 먼저
  match_field    text not null check (match_field in ('counterparty','description')),
  pattern        text not null,                  -- ILIKE 패턴
  direction      text not null default 'any' check (direction in ('in','out','any')),
  category_code  text not null references public.account_categories(code),
  vendor_id      int references public.vendors(id),
  is_active      boolean not null default true,
  note           text
);
comment on table public.classification_rules is '통장 적요 → 계정 자동분류 규칙';

-- ---------------------------------------------------------------------
-- 1. 원천 데이터 (1단계: 은행·카드·홈택스·POS 요약)
-- ---------------------------------------------------------------------
create table public.bank_transactions (
  id              bigint primary key,
  account_id      int not null references public.bank_accounts(id),
  tx_datetime     timestamp not null,
  tx_date         date generated always as (tx_datetime::date) stored,
  description     text not null,                 -- 적요 (타행이체, 카드입금, CMS ...)
  counterparty    text not null,                 -- 내용/거래처명
  deposit         bigint not null default 0 check (deposit >= 0),
  withdrawal      bigint not null default 0 check (withdrawal >= 0),
  balance         bigint not null,
  memo            text,
  -- ETL / 담당자 분류 결과 (원천 적재 시 null)
  category_code   text references public.account_categories(code),
  vendor_id       int references public.vendors(id),
  transfer_group  bigint,                        -- 내부이체 짝 묶음 ID
  classified_by   text check (classified_by in ('rule','manual','auto_transfer')),
  classified_at   timestamptz,
  check ((deposit > 0) <> (withdrawal > 0))
);
create index on public.bank_transactions (account_id, tx_datetime);
create index on public.bank_transactions (tx_date);
create index on public.bank_transactions (category_code);
comment on table public.bank_transactions is '은행 입출금 거래내역 (원천 + 분류)';

create table public.card_approvals (
  id               bigint primary key,
  store_code       text not null references public.stores(code),
  approval_date    date not null,
  card_company     text not null references public.card_companies(code),
  approval_count   int not null,
  approval_amount  bigint not null,
  cancel_amount    bigint not null default 0,
  unique (store_code, approval_date, card_company)
);
comment on table public.card_approvals is '카드 승인 내역 (일자·카드사별 집계, 여신금융협회 기준)';

create table public.card_settlements (
  id               bigint primary key,
  store_code       text not null references public.stores(code),
  card_company     text not null references public.card_companies(code),
  approval_date    date not null,
  deposit_date     date not null,
  sales_amount     bigint not null,
  fee_amount       bigint not null,
  deposit_amount   bigint not null,
  unique (store_code, approval_date, card_company)
);
create index on public.card_settlements (store_code, deposit_date);
comment on table public.card_settlements is '카드 입금(정산) 내역';

create table public.tax_invoices (
  id                   bigint primary key,
  approval_no          text not null unique,     -- 국세청 승인번호 (가상)
  store_code           text not null references public.stores(code),
  direction            text not null check (direction in ('purchase','sales')),
  doc_type             text not null check (doc_type in ('tax_invoice','invoice')),  -- 세금계산서 / 계산서(면세)
  issue_date           date not null,
  vendor_id            int references public.vendors(id),
  counterparty_name    text not null,
  counterparty_biz_no  text not null,
  item_name            text not null,
  supply_amount        bigint not null,
  tax_amount           bigint not null default 0,
  total_amount         bigint not null
);
create index on public.tax_invoices (store_code, issue_date);
create index on public.tax_invoices (vendor_id, issue_date);
comment on table public.tax_invoices is '홈택스 전자세금계산서·계산서';

create table public.pos_daily_payment (
  store_code            text not null references public.stores(code),
  sales_date            date not null,
  customer_count        int not null,
  total_sales           bigint not null,
  card_sales            bigint not null,
  cash_sales            bigint not null,
  local_currency_sales  bigint not null,           -- 지역화폐
  delivery_sales        bigint not null,           -- 배달앱
  primary key (store_code, sales_date)
);
comment on table public.pos_daily_payment is 'POS 일별 결제수단별 매출';

create table public.pos_daily_category (
  store_code       text not null references public.stores(code),
  sales_date       date not null,
  category_code    text not null references public.pos_categories(code),
  gross_sales      bigint not null,
  discount_amount  bigint not null,
  net_sales        bigint not null,
  primary key (store_code, sales_date, category_code)
);
comment on table public.pos_daily_category is 'POS 일별 대분류 매출';

-- ---------------------------------------------------------------------
-- 2. 행사(전단) — 광고비 지출 및 POS 할인 근거
-- ---------------------------------------------------------------------
create table public.promotions (
  id             int primary key,
  store_code     text not null references public.stores(code),
  name           text not null,
  start_date     date not null,
  end_date       date not null,
  discount_rate  numeric(4,3) not null,
  flyer_cost     bigint not null default 0
);
comment on table public.promotions is '전단·할인 행사';


-- ---------------------------------------------------------------------
-- 3. 사용자 / 데모
-- ---------------------------------------------------------------------
create table public.profiles (
  id            uuid primary key references auth.users(id) on delete cascade,
  display_name  text not null,
  role          text not null check (role in ('owner','finance','store_manager','marketing','md','consultant')),
  store_code    text references public.stores(code),
  created_at    timestamptz not null default now(),
  check (role <> 'store_manager' or store_code is not null)
);
comment on table public.profiles is '사용자 역할 (대표/경리/점장/마케팅/MD/분석가)';

create table public.demo_anomalies (
  id                  int primary key,
  anomaly_type        text not null,
  store_code          text references public.stores(code),
  start_date          date not null,
  end_date            date not null,
  description         text not null,
  expected_detection  text not null
);
comment on table public.demo_anomalies is '가상 데이터에 의도적으로 넣은 이상 사례 (탐지 기능 검증용 정답지)';

-- >>> 20261216000002_rls.sql
-- =====================================================================
-- 역할·지점별 접근 제어 (RLS)
--   owner(대표)       : 전체 열람, 사용자 관리
--   finance(경리)     : 자금·정산·원가 전체 열람 + 분류/규칙 수정
--   consultant(분석가): 전체 열람 + 분류/규칙 수정
--   store_manager(점장): 본인 지점의 POS·카드 정산만 (통장·손익 불가)
--   marketing / md    : 전 지점 POS·행사 (통장·손익 불가)
-- 데이터 적재는 service_role / postgres 로 수행 (RLS 우회).
-- =====================================================================

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create or replace function private.user_role()
returns text
language sql stable security definer set search_path = ''
as $$ select role from public.profiles where id = (select auth.uid()) $$;

create or replace function private.user_store()
returns text
language sql stable security definer set search_path = ''
as $$ select store_code from public.profiles where id = (select auth.uid()) $$;

revoke all on function private.user_role(), private.user_store() from public, anon;
grant execute on function private.user_role(), private.user_store() to authenticated;

-- ---------------------------------------------------------------------
-- 기본 권한: anon 차단, authenticated 는 SELECT 만 (행 범위는 RLS)
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'stores','account_categories','pos_categories','card_companies','holidays',
    'bank_accounts','vendors','card_fee_contracts','fixed_costs','classification_rules',
    'bank_transactions','card_approvals','card_settlements','tax_invoices',
    'pos_daily_payment','pos_daily_category','promotions',
    'profiles','demo_anomalies']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);   -- 데이터 적재(REST)용
  end loop;
end $$;
grant usage, select on all sequences in schema public to service_role;

-- ---------------------------------------------------------------------
-- 공통 코드: 로그인 사용자 모두 열람
-- ---------------------------------------------------------------------
create policy "codes_read" on public.stores             for select to authenticated using (true);
create policy "codes_read" on public.account_categories for select to authenticated using (true);
create policy "codes_read" on public.pos_categories     for select to authenticated using (true);
create policy "codes_read" on public.card_companies     for select to authenticated using (true);
create policy "codes_read" on public.holidays           for select to authenticated using (true);

-- ---------------------------------------------------------------------
-- 자금·원가 데이터: 대표 / 경리 / 분석가 전용
-- ---------------------------------------------------------------------
create policy "finance_read" on public.bank_accounts        for select to authenticated
  using ((select private.user_role()) in ('owner','finance','consultant'));
create policy "finance_read" on public.bank_transactions    for select to authenticated
  using ((select private.user_role()) in ('owner','finance','consultant'));
create policy "finance_read" on public.vendors              for select to authenticated
  using ((select private.user_role()) in ('owner','finance','consultant'));
create policy "finance_read" on public.card_fee_contracts   for select to authenticated
  using ((select private.user_role()) in ('owner','finance','consultant'));
create policy "finance_read" on public.fixed_costs          for select to authenticated
  using ((select private.user_role()) in ('owner','finance','consultant'));
create policy "finance_read" on public.classification_rules for select to authenticated
  using ((select private.user_role()) in ('owner','finance','consultant'));
create policy "finance_read" on public.tax_invoices         for select to authenticated
  using ((select private.user_role()) in ('owner','finance','consultant'));

-- 카드 승인·정산: 자금 담당 전체 + 점장은 본인 지점
create policy "card_read" on public.card_approvals for select to authenticated
  using (
    (select private.user_role()) in ('owner','finance','consultant')
    or ((select private.user_role()) = 'store_manager' and store_code = (select private.user_store()))
  );
create policy "card_read" on public.card_settlements for select to authenticated
  using (
    (select private.user_role()) in ('owner','finance','consultant')
    or ((select private.user_role()) = 'store_manager' and store_code = (select private.user_store()))
  );

-- POS·행사: 점장 제외 전 역할 전체, 점장은 본인 지점
create policy "pos_read" on public.pos_daily_payment for select to authenticated
  using (
    (select private.user_role()) in ('owner','finance','consultant','marketing','md')
    or ((select private.user_role()) = 'store_manager' and store_code = (select private.user_store()))
  );
create policy "pos_read" on public.pos_daily_category for select to authenticated
  using (
    (select private.user_role()) in ('owner','finance','consultant','marketing','md')
    or ((select private.user_role()) = 'store_manager' and store_code = (select private.user_store()))
  );
create policy "promo_read" on public.promotions for select to authenticated
  using (
    (select private.user_role()) in ('owner','finance','consultant','marketing','md')
    or ((select private.user_role()) = 'store_manager' and store_code = (select private.user_store()))
  );

-- ---------------------------------------------------------------------
-- 쓰기 권한
-- ---------------------------------------------------------------------
-- 통장 거래: 분류 관련 컬럼만 수정 가능 (금액·일시 등 원천은 불변)
grant update (category_code, vendor_id, transfer_group, classified_by, classified_at, memo)
  on public.bank_transactions to authenticated;
create policy "finance_classify" on public.bank_transactions for update to authenticated
  using      ((select private.user_role()) in ('owner','finance','consultant'))
  with check ((select private.user_role()) in ('owner','finance','consultant'));

-- 분류 규칙: 경리·분석가 관리
grant insert, update, delete on public.classification_rules to authenticated;
grant usage on sequence public.classification_rules_id_seq to authenticated;
create policy "rules_write" on public.classification_rules for insert to authenticated
  with check ((select private.user_role()) in ('owner','finance','consultant'));
create policy "rules_update" on public.classification_rules for update to authenticated
  using      ((select private.user_role()) in ('owner','finance','consultant'))
  with check ((select private.user_role()) in ('owner','finance','consultant'));
create policy "rules_delete" on public.classification_rules for delete to authenticated
  using ((select private.user_role()) in ('owner','finance','consultant'));

-- 행사: 마케팅·대표 관리
grant insert, update, delete on public.promotions to authenticated;
create policy "promo_insert" on public.promotions for insert to authenticated
  with check ((select private.user_role()) in ('owner','marketing','consultant'));
create policy "promo_update" on public.promotions for update to authenticated
  using      ((select private.user_role()) in ('owner','marketing','consultant'))
  with check ((select private.user_role()) in ('owner','marketing','consultant'));
create policy "promo_delete" on public.promotions for delete to authenticated
  using ((select private.user_role()) in ('owner','marketing','consultant'));

-- ---------------------------------------------------------------------
-- 프로필: 본인 행 열람, 대표는 전체 열람·관리 (본인 역할 변경 불가)
-- ---------------------------------------------------------------------
create policy "profile_read" on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select private.user_role()) = 'owner');
grant insert, update, delete on public.profiles to authenticated;
create policy "profile_insert" on public.profiles for insert to authenticated
  with check ((select private.user_role()) = 'owner');
create policy "profile_update" on public.profiles for update to authenticated
  using      ((select private.user_role()) = 'owner' and id <> (select auth.uid()))
  with check ((select private.user_role()) = 'owner');
create policy "profile_delete" on public.profiles for delete to authenticated
  using ((select private.user_role()) = 'owner' and id <> (select auth.uid()));

-- 데모 정답지: 대표·분석가
create policy "demo_read" on public.demo_anomalies for select to authenticated
  using ((select private.user_role()) in ('owner','consultant'));

-- >>> 20261216000003_etl_views.sql
-- =====================================================================
-- ETL (자동분류·내부이체 매칭) + 대시보드 집계 뷰
--   * 모든 뷰는 security_invoker = true → 조회자의 RLS 가 그대로 적용됨
--   * 금액은 부가세 포함 현금 기준. 본사 공통비는 월 매출 비중으로 지점 배부
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. 공통: 영업일 달력, 데이터 기준일
-- ---------------------------------------------------------------------
create or replace view public.v_business_calendar with (security_invoker = true) as
select cal_date, is_business_day,
       count(*) filter (where is_business_day) over (order by cal_date) as bd_seq
from (
  select d::date as cal_date,
         extract(isodow from d) < 6
           and not exists (select 1 from public.holidays h where h.holiday_date = d::date) as is_business_day
  from generate_series(date '2024-11-01', date '2027-12-31', interval '1 day') d
) x;
comment on view public.v_business_calendar is '영업일 달력 (bd_seq: 누적 영업일 번호)';

create or replace function public.data_as_of()
returns date language sql stable security definer set search_path = '' as
$$ select coalesce(max(tx_date), current_date) from public.bank_transactions $$;
comment on function public.data_as_of() is '데이터 기준일 (통장 거래 최종일)';

-- ---------------------------------------------------------------------
-- 1. ETL: 내부이체 매칭 → 규칙 분류
-- ---------------------------------------------------------------------
create or replace function public.run_etl(p_reset boolean default false)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_pairs int; v_rule int; v_total int; v_null int;
begin
  if not (coalesce(auth.role(), '') = 'service_role'
          or (auth.uid() is null and coalesce(auth.role(), '') in ('', 'postgres'))   -- SQL Editor
          or private.user_role() in ('owner', 'finance', 'consultant')) then
    raise exception '권한이 없습니다 (대표·경리·분석가만 실행 가능)';
  end if;

  if p_reset then   -- 수동 분류(manual)는 보존
    update public.bank_transactions
       set category_code = null, vendor_id = null, transfer_group = null, classified_by = null, classified_at = null
     where classified_by in ('rule', 'auto_transfer');
  end if;

  -- (1) 내부이체: 같은 시각·같은 금액의 출금/입금 쌍 (거래처명이 자사 계좌)
  with w as (
    select id, account_id, tx_datetime, withdrawal as amt,
           row_number() over (partition by tx_datetime, withdrawal order by id) as rn
      from public.bank_transactions
     where withdrawal > 0 and counterparty like '이플러스%' and classified_by is distinct from 'manual'
       and transfer_group is null
  ), d as (
    select id, account_id, tx_datetime, deposit as amt,
           row_number() over (partition by tx_datetime, deposit order by id) as rn
      from public.bank_transactions
     where deposit > 0 and counterparty like '이플러스%' and classified_by is distinct from 'manual'
       and transfer_group is null
  ), pairs as (
    select w.id as wid, d.id as did
      from w join d on d.tx_datetime = w.tx_datetime and d.amt = w.amt and d.rn = w.rn
                   and d.account_id <> w.account_id
  ), upd as (
    update public.bank_transactions t
       set category_code = 'internal', transfer_group = least(p.wid, p.did),
           classified_by = 'auto_transfer', classified_at = now()
      from pairs p
     where t.id in (p.wid, p.did)
    returning 1
  )
  select count(*) into v_pairs from upd;

  -- (2) 규칙: 우선순위가 가장 높은 규칙 1개 적용
  with m as (
    select distinct on (t.id) t.id, r.category_code, r.vendor_id
      from public.bank_transactions t
      join public.classification_rules r
        on r.is_active
       and (r.direction = 'any' or (r.direction = 'in' and t.deposit > 0) or (r.direction = 'out' and t.withdrawal > 0))
       and (case r.match_field when 'counterparty' then t.counterparty else t.description end) ilike r.pattern
     where t.category_code is null
     order by t.id, r.priority, r.id
  ), upd as (
    update public.bank_transactions t
       set category_code = m.category_code, vendor_id = m.vendor_id, classified_by = 'rule', classified_at = now()
      from m where t.id = m.id
    returning 1
  )
  select count(*) into v_rule from upd;

  select count(*), count(*) filter (where category_code is null)
    into v_total, v_null from public.bank_transactions;
  return jsonb_build_object('transfer_rows', v_pairs, 'rule_rows', v_rule,
                            'total', v_total, 'unclassified', v_null,
                            'classified_ratio', round(1 - v_null::numeric / greatest(v_total, 1), 4));
end $$;
revoke all on function public.run_etl(boolean) from public, anon;
grant execute on function public.run_etl(boolean) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 2. 통장 거래 기본 뷰
-- ---------------------------------------------------------------------
create or replace view public.v_bank_tx with (security_invoker = true) as
select t.id, t.tx_datetime, t.tx_date, date_trunc('month', t.tx_date)::date as month,
       t.account_id, a.alias as account_alias, a.purpose as account_purpose, a.store_code,
       t.description, t.counterparty, t.deposit, t.withdrawal, t.deposit - t.withdrawal as amount, t.balance, t.memo,
       t.category_code, coalesce(c.name, '미분류') as category_name, coalesce(c.grp, 'unclassified') as category_grp,
       t.vendor_id, v.name as vendor_name, t.transfer_group, t.classified_by
from public.bank_transactions t
join public.bank_accounts a on a.id = t.account_id
left join public.account_categories c on c.code = t.category_code
left join public.vendors v on v.id = t.vendor_id;

-- 미분류 큐 (경리 작업 목록) + 추천 분류(같은 거래처의 과거 수동 분류)
create or replace view public.v_unclassified_queue with (security_invoker = true) as
select b.id, b.tx_datetime, b.account_alias, b.store_code, b.description, b.counterparty,
       b.deposit, b.withdrawal, b.memo,
       (select t2.category_code from public.bank_transactions t2
         where t2.counterparty = b.counterparty and t2.classified_by = 'manual'
         order by t2.classified_at desc limit 1) as suggested_category,
       count(*) over (partition by b.counterparty) as same_counterparty_count
from public.v_bank_tx b
where b.category_code is null;

-- ---------------------------------------------------------------------
-- 3. 잔액
-- ---------------------------------------------------------------------
create or replace view public.v_daily_balance with (security_invoker = true) as
with last_of_day as (
  select distinct on (account_id, tx_date) account_id, tx_date, balance
    from public.bank_transactions
   order by account_id, tx_date, tx_datetime desc, id desc
), flows as (
  select account_id, tx_date,
         sum(deposit) filter (where category_code is distinct from 'internal') as inflow,
         sum(withdrawal) filter (where category_code is distinct from 'internal') as outflow,
         sum(deposit - withdrawal) filter (where category_code = 'internal') as transfer_net
    from public.bank_transactions group by 1, 2
), grid as (
  select a.id as account_id, d::date as dt
    from public.bank_accounts a
   cross join generate_series((select min(opening_date) from public.bank_accounts), public.data_as_of(), interval '1 day') d
), j as (
  select g.account_id, g.dt, l.balance,
         count(l.balance) over (partition by g.account_id order by g.dt) as grp
    from grid g left join last_of_day l on l.account_id = g.account_id and l.tx_date = g.dt
)
select j.account_id, a.alias as account_alias, a.store_code, a.purpose, j.dt as balance_date,
       coalesce(first_value(j.balance) over (partition by j.account_id, j.grp order by j.dt), a.opening_balance)
         as closing_balance,
       a.min_balance,
       coalesce(f.inflow, 0) as inflow, coalesce(f.outflow, 0) as outflow, coalesce(f.transfer_net, 0) as transfer_net
from j
join public.bank_accounts a on a.id = j.account_id
left join flows f on f.account_id = j.account_id and f.tx_date = j.dt;
comment on view public.v_daily_balance is '계좌별 일말 잔액 (거래 없는 날은 전일 잔액 유지), 일별 외부 입출금';

-- ---------------------------------------------------------------------
-- 4. 월별 현금흐름 (내부이체 제외)
-- ---------------------------------------------------------------------
create or replace view public.v_monthly_cashflow with (security_invoker = true) as
select month, store_code, coalesce(category_code, 'unclassified') as category_code, category_name, category_grp,
       sum(deposit) as inflow, sum(withdrawal) as outflow, sum(amount) as net, count(*) as tx_count
from public.v_bank_tx
where category_grp <> 'transfer'
group by 1, 2, 3, 4, 5;

-- ---------------------------------------------------------------------
-- 5. 지점별 월 손익 (관리회계 기준)
-- ---------------------------------------------------------------------
create or replace view public.v_monthly_pnl_store with (security_invoker = true) as
with sales as (
  select store_code, date_trunc('month', sales_date)::date as month,
         sum(total_sales) as sales, sum(customer_count) as customers, sum(delivery_sales) as delivery_sales
    from public.pos_daily_payment group by 1, 2
), sales_sh as (
  select *, sales::numeric / sum(sales) over (partition by month) as sales_share from sales
), cogs as (
  select store_code, date_trunc('month', issue_date)::date as month, sum(total_amount) as cogs
    from public.tax_invoices where direction = 'purchase' group by 1, 2
), card_fee as (
  select store_code, date_trunc('month', approval_date)::date as month, sum(fee_amount) as card_fee
    from public.card_settlements group by 1, 2
), dlv_rate as (   -- 배달앱 실수수료율 = 1 - 통장 정산액 / POS 배달매출 (전체 기간)
  select a.store_code,
         1 - sum(t.deposit)::numeric / nullif((select sum(delivery_sales) from public.pos_daily_payment p
                                                where p.store_code = a.store_code), 0) as rate
    from public.bank_transactions t join public.bank_accounts a on a.id = t.account_id
   where t.category_code = 'sales_delivery' group by a.store_code
), store_opex as (
  select b.store_code, b.month,
         sum(b.withdrawal) filter (where b.category_code in ('rent', 'maintenance')) as occupancy,
         sum(b.withdrawal) filter (where b.category_code in ('utility_elec', 'utility_water', 'utility_gas')) as utilities,
         sum(b.withdrawal) filter (where b.category_grp = 'opex'
                                     and b.category_code not in ('rent', 'maintenance', 'utility_elec', 'utility_water', 'utility_gas', 'equipment')
                                      or b.category_code = 'misc') as other_opex
    from public.v_bank_tx b where b.store_code <> 'HQ' group by 1, 2
), hq as (
  select month,
         sum(withdrawal) filter (where category_code in ('payroll', 'social_ins', 'withholding')) as labor,
         sum(withdrawal) filter (where category_code in ('card_corp', 'fees', 'interest', 'misc', 'rental', 'supplies', 'telecom')) as hq_common
    from public.v_bank_tx where store_code = 'HQ' group by 1
)
select s.month, s.store_code, st.name as store_name,
       s.sales, s.customers, round(s.sales::numeric / nullif(s.customers, 0)) as avg_ticket,
       coalesce(c.cogs, 0) as cogs,
       s.sales - coalesce(c.cogs, 0) as gross_profit,
       coalesce(f.card_fee, 0) + round(s.delivery_sales * coalesce(d.rate, 0)) as payment_fees,
       round(coalesce(h.labor, 0) * s.sales_share) as labor,
       coalesce(o.occupancy, 0) as occupancy,
       coalesce(o.utilities, 0) as utilities,
       coalesce(o.other_opex, 0) as other_opex,
       round(coalesce(h.hq_common, 0) * s.sales_share) as hq_common,
       s.sales - coalesce(c.cogs, 0) - coalesce(f.card_fee, 0) - round(s.delivery_sales * coalesce(d.rate, 0))
         - round(coalesce(h.labor, 0) * s.sales_share) - coalesce(o.occupancy, 0) - coalesce(o.utilities, 0)
         - coalesce(o.other_opex, 0) - round(coalesce(h.hq_common, 0) * s.sales_share) as operating_profit,
       round(s.sales_share, 4) as sales_share
from sales_sh s
join public.stores st on st.code = s.store_code
left join cogs c on c.store_code = s.store_code and c.month = s.month
left join card_fee f on f.store_code = s.store_code and f.month = s.month
left join dlv_rate d on d.store_code = s.store_code
left join store_opex o on o.store_code = s.store_code and o.month = s.month
left join hq h on h.month = s.month;
comment on view public.v_monthly_pnl_store is
  '지점별 월 손익 (부가세 포함 현금 기준). 인건비·본사공통비는 월 매출 비중으로 배부. 설비투자·차입·세금 제외';

-- ---------------------------------------------------------------------
-- 6. 매출 (POS)
-- ---------------------------------------------------------------------
create or replace view public.v_daily_sales with (security_invoker = true) as
select p.store_code, p.sales_date, extract(isodow from p.sales_date)::int as weekday,
       p.total_sales, p.customer_count, p.card_sales, p.cash_sales, p.local_currency_sales, p.delivery_sales,
       ly.total_sales as ly_total_sales,                   -- 364일 전(같은 요일)
       h.name as holiday_name
from public.pos_daily_payment p
left join public.pos_daily_payment ly on ly.store_code = p.store_code and ly.sales_date = p.sales_date - 364
left join public.holidays h on h.holiday_date = p.sales_date;

create or replace view public.v_monthly_category_sales with (security_invoker = true) as
select date_trunc('month', c.sales_date)::date as month, c.store_code, c.category_code, pc.name as category_name,
       sum(c.gross_sales) as gross_sales, sum(c.discount_amount) as discount_amount, sum(c.net_sales) as net_sales
from public.pos_daily_category c join public.pos_categories pc on pc.code = c.category_code
group by 1, 2, 3, 4;

-- ---------------------------------------------------------------------
-- 7. 원가 (매입처)
-- ---------------------------------------------------------------------
create or replace view public.v_monthly_vendor_cost with (security_invoker = true) as
select date_trunc('month', i.issue_date)::date as month, i.store_code, i.vendor_id, v.name as vendor_name,
       v.category, pc.name as category_name, v.tax_type,
       count(*) as invoice_count, sum(i.supply_amount) as supply_amount, sum(i.tax_amount) as tax_amount,
       sum(i.total_amount) as total_amount
from public.tax_invoices i
join public.vendors v on v.id = i.vendor_id
join public.pos_categories pc on pc.code = v.category
where i.direction = 'purchase'
group by 1, 2, 3, 4, 5, 6, 7;

-- ---------------------------------------------------------------------
-- 8. 카드 정산 대사
-- ---------------------------------------------------------------------
create or replace view public.v_card_reconciliation with (security_invoker = true) as
with cal as materialized (select * from public.v_business_calendar),
base as (
  select a.store_code, a.approval_date, a.card_company, cc.name as card_company_name,
         a.approval_amount - a.cancel_amount as net_amount, cc.settle_lag_days,
         (select k.fee_rate from public.card_fee_contracts k
           where k.store_code = a.store_code and k.card_company = a.card_company and k.effective_from <= a.approval_date
           order by k.effective_from desc limit 1) as contract_rate
    from public.card_approvals a join public.card_companies cc on cc.code = a.card_company
), exp as (
  select b.*, c2.cal_date as expected_deposit_date
    from base b
    join cal c1 on c1.cal_date = b.approval_date
    join cal c2 on c2.is_business_day and c2.bd_seq = c1.bd_seq + b.settle_lag_days
)
select e.store_code, e.approval_date, e.card_company, e.card_company_name, e.net_amount,
       e.expected_deposit_date, s.deposit_date, s.sales_amount, s.fee_amount, s.deposit_amount,
       e.contract_rate,
       round(s.fee_amount::numeric / nullif(s.sales_amount, 0), 5) as actual_rate,
       s.fee_amount - round(s.sales_amount * e.contract_rate) as fee_excess,
       case
         when s.store_code is null and e.expected_deposit_date > public.data_as_of() then 'pending'
         when s.store_code is null then 'missing'
         when s.sales_amount <> e.net_amount then 'amount_mismatch'
         when s.deposit_date > e.expected_deposit_date then 'late'
         when abs(s.fee_amount - round(s.sales_amount * e.contract_rate)) > greatest(10, s.sales_amount * 0.0005) then 'fee_mismatch'
         else 'ok'
       end as status
from exp e
left join public.card_settlements s
  on s.store_code = e.store_code and s.approval_date = e.approval_date and s.card_company = e.card_company;
comment on view public.v_card_reconciliation is '카드 승인 ↔ 정산 대사 (ok/pending/missing/late/fee_mismatch/amount_mismatch)';

-- 카드사 정산내역 ↔ 통장 실입금 (입금일·카드사 단위)
create or replace view public.v_card_deposit_match with (security_invoker = true) as
with s as (
  select store_code, card_company, deposit_date, sum(deposit_amount) as settled
    from public.card_settlements group by 1, 2, 3
), b as (
  select a.store_code, cc.code as card_company, t.tx_date as deposit_date, sum(t.deposit) as banked
    from public.bank_transactions t
    join public.bank_accounts a on a.id = t.account_id
    join public.card_companies cc on cc.deposit_label = t.counterparty
   where t.deposit > 0 and t.category_code = 'sales_card'
   group by 1, 2, 3
)
select coalesce(s.store_code, b.store_code) as store_code, coalesce(s.card_company, b.card_company) as card_company,
       coalesce(s.deposit_date, b.deposit_date) as deposit_date,
       coalesce(s.settled, 0) as settled, coalesce(b.banked, 0) as banked,
       coalesce(b.banked, 0) - coalesce(s.settled, 0) as diff
from s full join b on b.store_code = s.store_code and b.card_company = s.card_company and b.deposit_date = s.deposit_date
where coalesce(s.deposit_date, b.deposit_date) between (select min(approval_date) + 7 from public.card_settlements)
                                                  and public.data_as_of();   -- 기간 초 이전 승인분 입금 제외

-- ---------------------------------------------------------------------
-- 9. 현금·지역화폐·배달앱 입금 대사 (주 단위)
-- ---------------------------------------------------------------------
create or replace view public.v_receipt_reconciliation with (security_invoker = true) as
with cal as materialized (select * from public.v_business_calendar),
dlv_ratio as (
  select a.store_code,
         sum(t.deposit)::numeric / nullif((select sum(delivery_sales) from public.pos_daily_payment p
                                            where p.store_code = a.store_code), 0) as ratio
    from public.bank_transactions t join public.bank_accounts a on a.id = t.account_id
   where t.category_code = 'sales_delivery' group by a.store_code
),
expected as (
  -- 현금·지역화폐: 다음 영업일 입금
  select p.store_code, ch.channel, nb.cal_date as expected_date, ch.amount
    from public.pos_daily_payment p
    cross join lateral (values ('cash', p.cash_sales), ('local_currency', p.local_currency_sales)) ch(channel, amount)
    join cal c0 on c0.cal_date = p.sales_date
    join cal nb on nb.is_business_day and nb.bd_seq = c0.bd_seq + 1
  union all
  -- 배달앱: 주간(월~일) 매출을 다음 주 수요일(영업일)에 수수료 차감 후 입금
  select p.store_code, 'delivery', nb.cal_date, round(p.delivery_sales * coalesce(r.ratio, 0))
    from public.pos_daily_payment p
    left join dlv_ratio r on r.store_code = p.store_code
    join cal w on w.cal_date = (date_trunc('week', p.sales_date)::date + 9)
    join cal nb on nb.is_business_day and nb.bd_seq = w.bd_seq + (case when w.is_business_day then 0 else 1 end)
), exp_w as (
  select store_code, channel, date_trunc('week', expected_date)::date as week_start, sum(amount) as expected_amount
    from expected where expected_date <= public.data_as_of() group by 1, 2, 3
), act_w as (
  select a.store_code,
         case t.category_code when 'sales_cash' then 'cash' when 'sales_local' then 'local_currency' else 'delivery' end as channel,
         date_trunc('week', t.tx_date)::date as week_start, sum(t.deposit) as actual_amount
    from public.bank_transactions t join public.bank_accounts a on a.id = t.account_id
   where t.category_code in ('sales_cash', 'sales_local', 'sales_delivery') group by 1, 2, 3
)
select coalesce(e.store_code, a.store_code) as store_code, coalesce(e.channel, a.channel) as channel,
       coalesce(e.week_start, a.week_start) as week_start,
       coalesce(e.expected_amount, 0) as expected_amount, coalesce(a.actual_amount, 0) as actual_amount,
       coalesce(a.actual_amount, 0) - coalesce(e.expected_amount, 0) as diff,
       round((coalesce(a.actual_amount, 0) - coalesce(e.expected_amount, 0))::numeric / nullif(e.expected_amount, 0), 4) as diff_rate
from exp_w e full join act_w a on a.store_code = e.store_code and a.channel = e.channel and a.week_start = e.week_start
where coalesce(e.week_start, a.week_start) >= date '2025-01-13';   -- 첫 주는 기간 이전 매출 입금이 섞여 제외
comment on view public.v_receipt_reconciliation is 'POS 결제수단별 예상 입금 vs 통장 실입금 (주 단위)';

-- ---------------------------------------------------------------------
-- 10. 고정비 점검 · 중복 지급
-- ---------------------------------------------------------------------
create or replace view public.v_fixed_cost_check with (security_invoker = true) as
with paid as (
  select f.id as fixed_cost_id, f.store_code, f.name, f.category_code, f.counterparty, f.amount as base_amount,
         b.month, sum(b.withdrawal) as paid_amount
    from public.fixed_costs f
    join public.v_bank_tx b on b.account_id = f.account_id and b.counterparty = f.counterparty and b.withdrawal > 0
   group by 1, 2, 3, 4, 5, 6, 7
)
select p.*,
       ly.paid_amount as ly_paid_amount,
       round(p.paid_amount::numeric / nullif(ly.paid_amount, 0), 3) as yoy_ratio,
       round(p.paid_amount::numeric / nullif(avg(p.paid_amount) over (partition by p.fixed_cost_id
              order by p.month rows between 3 preceding and 1 preceding), 0), 3) as vs_3m_ratio,
       (p.paid_amount::numeric / nullif(ly.paid_amount, 0) > 1.5 and p.category_code <> 'card_corp') as is_abnormal
from paid p
left join paid ly on ly.fixed_cost_id = p.fixed_cost_id and ly.month = (p.month - interval '1 year')::date;
comment on view public.v_fixed_cost_check is '고정비 월 지급액 점검 (전년 동월 대비 1.5배 초과 시 이상)';

create or replace view public.v_duplicate_payments with (security_invoker = true) as
select account_id, account_alias, store_code, tx_date, counterparty, withdrawal as amount,
       count(*) as times, array_agg(id order by tx_datetime) as tx_ids
from public.v_bank_tx
where withdrawal > 0 and category_grp in ('cogs', 'opex') and category_code <> 'payroll'
group by 1, 2, 3, 4, 5, 6
having count(*) > 1;

-- ---------------------------------------------------------------------
-- 11. 13주 자금 예측 (전년 동주 실적 × 성장률)
-- ---------------------------------------------------------------------
create or replace view public.v_cash_forecast_weekly with (security_invoker = true) as
with asof as (select public.data_as_of() as d),
cur as (
  select sum(closing_balance) as bal from public.v_daily_balance where balance_date = (select d from asof)
),
hist as (
  select date_trunc('week', tx_date)::date as wk, sum(deposit) as inflow, sum(withdrawal) as outflow
    from public.bank_transactions
   where coalesce(category_code, 'x') not in ('internal', 'borrowing', 'loan_principal', 'equipment')
   group by 1
),
cw as (select date_trunc('week', (select d from asof))::date as w),
g as (   -- 최근 완료 12주 매출입금 / 전년 동기 12주
  select coalesce(
           (select sum(inflow) from hist where wk >= (select w from cw) - 84 and wk < (select w from cw))
           / nullif((select sum(inflow) from hist where wk >= (select w from cw) - 448 and wk < (select w from cw) - 364), 0),
           1) as growth
),
wk as (
  select n, date_trunc('week', (select d from asof))::date + 7 * n as week_start from generate_series(1, 13) n
)
select w.n as week_no, w.week_start,
       round(coalesce(h.inflow, 0) * g.growth) as projected_inflow,
       round(coalesce(h.outflow, 0) * g.growth) as projected_outflow,
       round((coalesce(h.inflow, 0) - coalesce(h.outflow, 0)) * g.growth) as projected_net,
       cur.bal + sum(round((coalesce(h.inflow, 0) - coalesce(h.outflow, 0)) * g.growth)) over (order by w.n) as projected_balance,
       (select sum(min_balance) from public.bank_accounts) as alert_threshold,
       round(g.growth, 4) as growth_factor
from wk w cross join g cross join cur
left join hist h on h.wk = w.week_start - 364
order by w.n;
comment on view public.v_cash_forecast_weekly is '향후 13주 전사 잔액 예측 (전년 동주 순현금흐름 × 최근 12주 성장률, 차입·설비 제외)';

-- ---------------------------------------------------------------------
-- 12. 경보 피드
-- ---------------------------------------------------------------------
create or replace view public.v_alerts with (security_invoker = true) as
-- 카드 입금 누락
select 'card_deposit_missing'::text as alert_type, 'high'::text as severity, store_code,
       expected_deposit_date as event_date,
       card_company_name || ' ' || to_char(approval_date, 'MM/DD') || ' 승인분 입금 누락' as title,
       net_amount::bigint as amount, '예정일 ' || expected_deposit_date || ' 경과' as detail
  from public.v_card_reconciliation where status = 'missing'
union all
-- 카드 수수료 과다 (지점·카드사 단위 합산)
select 'card_fee_overcharge', 'high', store_code, min(approval_date),
       max(card_company_name) || ' 수수료율 ' || to_char(avg(actual_rate) * 100, 'FM0.00') || '% (계약 '
         || to_char(max(contract_rate) * 100, 'FM0.00') || '%)',
       sum(fee_excess)::bigint, count(*) || '일치, ' || min(approval_date) || ' ~ ' || max(approval_date)
  from public.v_card_reconciliation where status = 'fee_mismatch'
 group by store_code, card_company
union all
-- 현금 시재 부족
select 'cash_deposit_shortfall', 'high', store_code, week_start,
       to_char(week_start, 'MM/DD') || ' 주 현금 시재입금 부족 ' || to_char(-diff_rate * 100, 'FM990.0') || '%',
       (-diff)::bigint, '예상 ' || expected_amount || ' / 실입금 ' || actual_amount
  from public.v_receipt_reconciliation where channel = 'cash' and diff_rate < -0.05
union all
-- 배달앱·지역화폐 정산 미입금
select channel || '_settlement_delay', 'medium', store_code, week_start,
       to_char(week_start, 'MM/DD') || ' 주 ' || case channel when 'delivery' then '배달앱' else '지역화폐' end || ' 정산 미입금',
       (-diff)::bigint, '예상 ' || expected_amount || ' / 실입금 ' || actual_amount
  from public.v_receipt_reconciliation where channel in ('delivery', 'local_currency') and diff_rate < -0.5
union all
-- 중복 지급
select 'duplicate_payment', 'high', store_code, tx_date,
       counterparty || ' 동일 금액 ' || times || '회 출금', (amount * (times - 1))::bigint, account_alias
  from public.v_duplicate_payments
union all
-- 고정비 급증
select 'abnormal_expense', 'medium', store_code, month,
       name || ' 전년 동월 대비 ' || to_char(yoy_ratio, 'FM990.0') || '배', (paid_amount - ly_paid_amount)::bigint,
       to_char(month, 'YYYY-MM') || ' ' || counterparty
  from public.v_fixed_cost_check where is_abnormal
union all
-- 최소 잔액 하회 (연속 구간 단위)
select 'low_balance', 'high', store_code, min(balance_date),
       account_alias || ' 경보선 하회 (최저 ' || to_char(min(closing_balance) / 1e8, 'FM990.00') || '억)',
       min(closing_balance)::bigint, min(balance_date) || ' ~ ' || max(balance_date) || ' (' || count(*) || '일)'
  from (select *, balance_date - (row_number() over (partition by account_id order by balance_date))::int as grp
          from public.v_daily_balance where min_balance > 0 and closing_balance < min_balance) x
 group by account_id, account_alias, store_code, grp
union all
-- 자금 부족 예측
select 'forecast_shortage', 'high', 'HQ', min(week_start),
       '향후 13주 내 잔액 경보선 하회 예상 (' || to_char(min(week_start), 'MM/DD') || ' 주)',
       min(projected_balance)::bigint, '최저 예상 ' || to_char(min(projected_balance) / 1e8, 'FM990.00') || '억'
  from public.v_cash_forecast_weekly where projected_balance < alert_threshold
having count(*) > 0
union all
-- 미분류 거래
select 'unclassified', 'low', null, public.data_as_of(), '미분류 통장 거래 ' || count(*) || '건',
       sum(withdrawal + deposit)::bigint, '경리 분류 필요'
  from public.bank_transactions where category_code is null
having count(*) > 0;
comment on view public.v_alerts is '대시보드 경보 피드 (탐지 규칙 기반)';

-- ---------------------------------------------------------------------
-- 13. 대표 KPI 요약 (1행)
-- ---------------------------------------------------------------------
create or replace view public.v_kpi_summary with (security_invoker = true) as
with asof as (select public.data_as_of() as d),
bal as (
  select sum(closing_balance) as total_balance,
         sum(closing_balance) filter (where purpose = 'hq_main') as hq_main_balance,
         sum(min_balance) as min_balance
    from public.v_daily_balance where balance_date = (select d from asof)
),
mtd as (
  select sum(total_sales) filter (where sales_date >= date_trunc('month', (select d from asof))) as mtd_sales,
         sum(total_sales) filter (where sales_date >= date_trunc('month', (select d from asof)) - interval '1 year'
                                    and sales_date <= (select d from asof) - interval '1 year') as ly_mtd_sales,
         sum(total_sales) filter (where sales_date >= date_trunc('month', (select d from asof)) - interval '1 month'
                                    and sales_date <= (select d from asof) - interval '1 month') as pm_mtd_sales
    from public.pos_daily_payment
),
cf as (
  select sum(deposit - withdrawal) filter (where tx_date >= date_trunc('month', (select d from asof))) as mtd_net_cashflow,
         sum(deposit - withdrawal) filter (where tx_date >= date_trunc('month', (select d from asof)) - interval '1 month'
                                             and tx_date <= (select d from asof) - interval '1 month') as pm_mtd_net_cashflow
    from public.bank_transactions where coalesce(category_code, 'x') <> 'internal'
),
fc as (
  select min(projected_balance) as forecast_min_balance,
         min(week_start) filter (where projected_balance < alert_threshold) as forecast_shortage_week
    from public.v_cash_forecast_weekly
)
select (select d from asof) as as_of, bal.*, mtd.*, cf.*, fc.*,
       (select count(*) from public.bank_transactions where category_code is null) as unclassified_count,
       (select count(*) from public.v_alerts where severity = 'high') as high_alert_count
from bal, mtd, cf, fc;
comment on view public.v_kpi_summary is '대표 대시보드 상단 KPI (기준일 1행)';

-- ---------------------------------------------------------------------
-- 권한
-- ---------------------------------------------------------------------
do $$
declare v text;
begin
  foreach v in array array[
    'v_business_calendar','v_bank_tx','v_unclassified_queue','v_daily_balance','v_monthly_cashflow',
    'v_monthly_pnl_store','v_daily_sales','v_monthly_category_sales','v_monthly_vendor_cost',
    'v_card_reconciliation','v_card_deposit_match','v_receipt_reconciliation','v_fixed_cost_check',
    'v_duplicate_payments','v_cash_forecast_weekly','v_alerts','v_kpi_summary']
  loop
    execute format('revoke all on public.%I from anon', v);
    execute format('grant select on public.%I to authenticated, service_role', v);
  end loop;
end $$;
revoke all on function public.data_as_of() from public, anon;
grant execute on function public.data_as_of() to authenticated, service_role;
