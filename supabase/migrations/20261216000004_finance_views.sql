-- =====================================================================
-- 경리 화면용 집계 뷰
--   * 모두 security_invoker = true → 조회자의 RLS 그대로 (경리·대표·분석가만 행이 보임)
--   * 기존 데이터·분류는 건드리지 않음 (뷰 추가 + 2027-01-01 휴일 1건)
-- =====================================================================

-- 향후 30일 지급 일정 계산용 (영업일 달력은 holidays 테이블 기준)
insert into public.holidays (holiday_date, name, is_store_closed)
values ('2027-01-01', '신정', false)
on conflict (holiday_date) do nothing;

-- ---------------------------------------------------------------------
-- 1. 미분류 거래 — 거래처 단위 묶음 + 추천 분류
--    추천 순서: 같은 거래처의 과거 수동 분류 → 매입처 통장표시명(bank_label) 일치
-- ---------------------------------------------------------------------
create or replace view public.v_unclassified_groups with (security_invoker = true) as
with q as (
  select t.id, t.tx_date, t.counterparty, t.description, t.deposit, t.withdrawal, a.store_code
    from public.bank_transactions t
    join public.bank_accounts a on a.id = t.account_id
   where t.category_code is null
), manual as (
  select distinct on (t.counterparty) t.counterparty, t.category_code, t.vendor_id
    from public.bank_transactions t
   where t.classified_by = 'manual' and t.category_code is not null
   order by t.counterparty, t.classified_at desc nulls last
)
select q.counterparty,
       case when sum(q.withdrawal) = 0 then 'in' when sum(q.deposit) = 0 then 'out' else 'any' end as direction,
       count(*) as tx_count,
       sum(q.deposit) as total_in,
       sum(q.withdrawal) as total_out,
       min(q.tx_date) as first_date,
       max(q.tx_date) as last_date,
       array_agg(distinct q.store_code) as store_codes,
       min(q.description) as sample_description,
       coalesce(m.category_code, case when v.id is not null then 'cogs_' || v.category end) as suggested_category,
       coalesce(m.vendor_id, v.id) as suggested_vendor_id,
       case when m.category_code is not null then 'manual' when v.id is not null then 'vendor' end as suggest_source
from q
left join manual m on m.counterparty = q.counterparty
left join public.vendors v on v.bank_label = q.counterparty
group by q.counterparty, m.category_code, m.vendor_id, v.id, v.category;
comment on view public.v_unclassified_groups is '미분류 통장 거래를 거래처 단위로 묶고 분류를 추천';

-- ---------------------------------------------------------------------
-- 2. 카드사 수수료·대사 상태 (지점 × 카드사 × 승인월)
-- ---------------------------------------------------------------------
create or replace view public.v_card_fee_monthly with (security_invoker = true) as
select store_code, card_company, card_company_name,
       date_trunc('month', approval_date)::date as month,
       sum(net_amount) as approved_amount,
       coalesce(sum(sales_amount), 0) as settled_sales,
       coalesce(sum(fee_amount), 0) as fee_amount,
       round(sum(fee_amount)::numeric / nullif(sum(sales_amount), 0), 5) as actual_rate,
       max(contract_rate) as contract_rate,
       coalesce(sum(fee_excess) filter (where status = 'fee_mismatch'), 0) as fee_excess,
       count(*) filter (where status = 'ok') as n_ok,
       count(*) filter (where status = 'pending') as n_pending,
       count(*) filter (where status = 'missing') as n_missing,
       count(*) filter (where status = 'late') as n_late,
       count(*) filter (where status = 'fee_mismatch') as n_fee_mismatch,
       count(*) filter (where status = 'amount_mismatch') as n_amount_mismatch
from public.v_card_reconciliation
group by 1, 2, 3, 4;
comment on view public.v_card_fee_monthly is '카드 승인월별 실제 수수료율 vs 계약 수수료율, 대사 상태 건수';

-- ---------------------------------------------------------------------
-- 3. 향후 지급 일정 (기준일 다음 날부터 35일)
--    vendor : 발행된 세금계산서·계산서 → 매입처 지급주기로 지급일 산출 (확정)
--    fixed  : 고정비 목록 → 최근 실지급액 (예상)
--    payroll: 급여·4대보험·원천세 → 최근 월 실적 (예상)
-- ---------------------------------------------------------------------
create or replace view public.v_payment_schedule with (security_invoker = true) as
with
cal as materialized (select cal_date, is_business_day from public.v_business_calendar),
asof as (select public.data_as_of() as d),
inv as (
  select i.store_code, v.id as vendor_id, v.name as vendor_name, v.category, i.total_amount,
         case v.payment_cycle
           when 'weekly' then date_trunc('week', i.issue_date)::date + 7
           when 'semimonthly' then
             case when extract(day from i.issue_date) <= 15
                  then (date_trunc('month', i.issue_date) + interval '1 month - 1 day')::date
                  else (date_trunc('month', i.issue_date) + interval '1 month 14 days')::date end
           else (date_trunc('month', i.issue_date) + interval '1 month')::date
                + (least(coalesce(v.payment_day, 25),
                         extract(day from date_trunc('month', i.issue_date) + interval '2 month - 1 day')::int) - 1)
         end as base_date,
         (v.payment_cycle = 'semimonthly' and extract(day from i.issue_date) <= 15) as roll_back
    from public.tax_invoices i
    join public.vendors v on v.id = i.vendor_id
   where i.direction = 'purchase'
     and i.issue_date > (select d from asof) - 70
), inv_pay as (
  select inv.*,
         case when roll_back
              then (select max(c.cal_date) from cal c where c.is_business_day and c.cal_date <= inv.base_date)
              else (select min(c.cal_date) from cal c where c.is_business_day and c.cal_date >= inv.base_date)
         end as pay_date
    from inv
), months as (
  select (date_trunc('month', (select d from asof)) + make_interval(months => k))::date as m
    from generate_series(0, 2) k
), fc_latest as (
  select distinct on (fixed_cost_id) fixed_cost_id, paid_amount
    from public.v_fixed_cost_check
   order by fixed_cost_id, month desc
), fc_pay as (
  select f.store_code, f.name, f.category_code, coalesce(l.paid_amount, f.amount) as amount,
         (select min(c.cal_date) from cal c
           where c.is_business_day
             and c.cal_date >= make_date(extract(year from mo.m)::int, extract(month from mo.m)::int,
                                         least(f.pay_day, extract(day from mo.m + interval '1 month - 1 day')::int))) as pay_date
    from public.fixed_costs f
    left join fc_latest l on l.fixed_cost_id = f.id
    cross join months mo
), pr_month as (
  select max(date_trunc('month', t.tx_date))::date as m
    from public.bank_transactions t
   where t.category_code = 'payroll' and t.memo like '%월급여'
), pr as (
  select t.category_code, sum(t.withdrawal) as amount
    from public.bank_transactions t
   where t.category_code in ('payroll', 'social_ins', 'withholding')
     and date_trunc('month', t.tx_date)::date = (select m from pr_month)
     and coalesce(t.memo, '') <> '명절상여'
   group by 1
), pr_pay as (
  select pr.category_code, pr.amount,
         case when pr.category_code = 'payroll'
              then (select max(c.cal_date) from cal c where c.is_business_day and c.cal_date <= make_date(extract(year from mo.m)::int, extract(month from mo.m)::int, 10))
              else (select min(c.cal_date) from cal c where c.is_business_day and c.cal_date >= make_date(extract(year from mo.m)::int, extract(month from mo.m)::int, 10))
         end as pay_date
    from pr cross join months mo
)
select * from (
  select 'vendor'::text as kind, store_code, pay_date, vendor_name as payee, 'cogs_' || category as category_code,
         sum(total_amount)::bigint as amount, count(*)::int as doc_count, false as is_estimate
    from inv_pay group by store_code, pay_date, vendor_name, category
  union all
  select 'fixed', store_code, pay_date, name, category_code, amount::bigint, 1, true from fc_pay
  union all
  select 'payroll', 'HQ', pay_date,
         case category_code when 'payroll' then '급여' when 'social_ins' then '4대보험' else '원천세' end,
         category_code, amount::bigint, 1, true
    from pr_pay
) s
where s.pay_date > (select d from asof)
  and s.pay_date <= (select d from asof) + 35;
comment on view public.v_payment_schedule is '향후 35일 지급 예정 (매입 대금 확정 + 고정비·급여 예상)';

-- ---------------------------------------------------------------------
-- 4. 지점 간 내부이체 흐름 (월 × 출금계좌 → 입금계좌)
-- ---------------------------------------------------------------------
create or replace view public.v_transfer_flow with (security_invoker = true) as
select date_trunc('month', w.tx_date)::date as month,
       w.account_id as from_account, aw.alias as from_alias, aw.store_code as from_store,
       d.account_id as to_account, ad.alias as to_alias, ad.store_code as to_store,
       count(*) as times, sum(w.withdrawal) as amount
from public.bank_transactions w
join public.bank_transactions d on d.transfer_group = w.transfer_group and d.deposit > 0 and d.id <> w.id
join public.bank_accounts aw on aw.id = w.account_id
join public.bank_accounts ad on ad.id = d.account_id
where w.category_code = 'internal' and w.withdrawal > 0 and w.transfer_group is not null
group by 1, 2, 3, 4, 5, 6, 7;
comment on view public.v_transfer_flow is '내부이체: 월별 출금계좌 → 입금계좌 합계';

grant select on public.v_unclassified_groups, public.v_card_fee_monthly,
                public.v_payment_schedule, public.v_transfer_flow
  to authenticated, service_role;
