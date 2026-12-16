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
