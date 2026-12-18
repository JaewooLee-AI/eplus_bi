-- =====================================================================
-- E플러스마트 BI · 1단계 스키마 (자금·정산·원가). 날씨·인구 등 외부데이터는 2단계에서 추가
-- 모든 금액 단위: 원(KRW, bigint). 날짜·시각: 한국 현지시각(KST) 기준 timestamp.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. 마스터 / 코드 테이블
-- ---------------------------------------------------------------------
create table public.stores (
  code         text primary key,                 -- PN(평내) HP(광주) TG(퇴계원) HQ(본사)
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
