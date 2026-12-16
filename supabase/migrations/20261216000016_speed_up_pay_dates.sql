-- =====================================================================
-- 016. 느린 화면 개선: 지급 예정일 계산 방식 변경 (결과는 같음)
--   매입 대금 지급 대사(v_vendor_payment_match, 대사 업무 화면)와 지급 예정(v_payment_schedule, 경리 화면)이
--   세금계산서마다 '다음 영업일'을 달력에서 하나씩 찾던 것(상관 서브쿼리, 각 2~3초)을
--   달력 전체에 대해 한 번 계산한 표(bdl)와 조인하는 방식으로 바꾼다.
-- SQL Editor 에서 한 번 실행 (015 이후). 여러 번 실행해도 안전.
-- =====================================================================

create or replace view private.v_vendor_payment_match with (security_invoker = true) as
with cal as materialized (select cal_date, is_business_day from public.v_business_calendar),
asof as (select public.data_as_of() as d),
inv as (
  select i.store_code, v.id as vendor_id, v.name as vendor_name, v.bank_label, v.payment_cycle, i.total_amount,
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
   where i.direction = 'purchase' and i.issue_date > (select d from asof) - 200
), bdl as materialized (   -- 016: 날짜별 '그날 이후 첫 영업일 / 그날 이전 마지막 영업일'을 한 번에 계산
  select cal_date,
         min(case when is_business_day then cal_date end)
           over (order by cal_date rows between current row and unbounded following) as next_bd,
         max(case when is_business_day then cal_date end)
           over (order by cal_date rows between unbounded preceding and current row) as prev_bd
    from cal
), dated as (
  select inv.*, case when inv.roll_back then b.prev_bd else b.next_bd end as pay_date
    from inv left join bdl b on b.cal_date = inv.base_date
), due as (
  select store_code, vendor_id, vendor_name, bank_label, payment_cycle, pay_date,
         sum(total_amount) as expected, count(*) as n_invoices
    from dated group by 1, 2, 3, 4, 5, 6
), w as (
  select due.*, lead(pay_date) over (partition by store_code, vendor_id order by pay_date) as next_pay_date
    from due
), pay as (
  select a.store_code, t.counterparty, t.tx_date, t.withdrawal
    from public.bank_transactions t join public.bank_accounts a on a.id = t.account_id
   where t.withdrawal > 0 and t.tx_date > (select d from asof) - 220
)
select w.store_code, w.vendor_id, w.vendor_name, w.payment_cycle, w.pay_date, w.n_invoices, w.expected,
       coalesce(p.actual, 0) as actual, coalesce(p.actual, 0) - w.expected as diff, p.last_paid
  from w
  left join lateral (
    select sum(p.withdrawal) as actual, max(p.tx_date) as last_paid
      from pay p
     where p.store_code = w.store_code and p.counterparty = w.bank_label
       and p.tx_date >= w.pay_date - 3
       and p.tx_date < coalesce(w.next_pay_date - 3, (select d from asof) + 1)
  ) p on true
 where w.pay_date <= (select d from asof) and w.pay_date > (select d from asof) - 120;
comment on view private.v_vendor_payment_match is '매입 대금: 지급 예정일별 세금계산서 합계 vs 통장 출금 (최근 120일)';

create or replace view private.v_payment_schedule with (security_invoker = true) as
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
), bdl as materialized (   -- 016: 날짜별 '그날 이후 첫 영업일 / 그날 이전 마지막 영업일'을 한 번에 계산
  select cal_date,
         min(case when is_business_day then cal_date end)
           over (order by cal_date rows between current row and unbounded following) as next_bd,
         max(case when is_business_day then cal_date end)
           over (order by cal_date rows between unbounded preceding and current row) as prev_bd
    from cal
), inv_pay as (
  select inv.*, case when inv.roll_back then b.prev_bd else b.next_bd end as pay_date
    from inv left join bdl b on b.cal_date = inv.base_date
), months as (
  select (date_trunc('month', (select d from asof)) + make_interval(months => k))::date as m
    from generate_series(0, 2) k
), fc_latest as (
  select distinct on (fixed_cost_id) fixed_cost_id, paid_amount
    from private.v_fixed_cost_check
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
   where f.is_active                                  -- 015: 해지한 고정비는 지급 예정에서 제외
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
comment on view private.v_payment_schedule is '향후 35일 지급 예정 (매입 대금 확정 + 고정비·급여 예상)';

notify pgrst, 'reload schema';
