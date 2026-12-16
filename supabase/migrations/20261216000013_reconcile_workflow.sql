-- =====================================================================
-- 013 대사 업무 — 예외 목록 + 처리 기록
--   - 이미 있는 대사 뷰(카드 정산·카드 입금·현금/지역화폐/배달 입금·중복 지급·고정비)에
--     매입 대금 지급 대사(세금계산서 ↔ 통장 출금)를 더해, 예외 건을 한 목록(v_recon_items)으로 모음
--   - 예외 건은 계산으로 생기므로 키(item_key)로 처리 상태·메모를 붙인다 (recon_items)
--     · 상태: open(미처리, 기록 없음) / in_progress(처리 중) / resolved(해결) / accepted(예외 인정)
--     · 원인이 해소되면(예: 정산 도착) 목록에서 자동으로 빠지고, 기록은 '자동 해소'로 남음
--   - 조회: 경영관리·경리·분석가 / 처리: 경영관리·경리 (set_recon_status 함수로만)
-- SQL Editor 에서 한 번 실행 (012 이후).
-- =====================================================================

-- 1) 처리 기록 ------------------------------------------------------------------
create table if not exists public.recon_items (
  item_key          text primary key,
  source            text not null,
  store_code        text references public.stores(code),
  status            text not null check (status in ('in_progress', 'resolved', 'accepted')),
  memo              text,
  snapshot          jsonb,                       -- 처리 당시 내용(제목·금액) — 자동 해소 뒤에도 보여 주기 위함
  updated_by_email  text,
  updated_at        timestamptz not null default now()
);
create table if not exists public.recon_item_log (
  id         bigint generated always as identity primary key,
  item_key   text not null,
  status     text not null,                      -- open 으로 되돌린 것도 기록
  memo       text,
  by_email   text,
  at         timestamptz not null default now()
);
create index if not exists recon_item_log_key on public.recon_item_log (item_key, at desc);

alter table public.recon_items enable row level security;
alter table public.recon_item_log enable row level security;
drop policy if exists exec_read on public.recon_items;
drop policy if exists exec_read on public.recon_item_log;
create policy exec_read on public.recon_items for select to authenticated
  using ((select private.user_role()) in ('owner', 'finance', 'consultant'));
create policy exec_read on public.recon_item_log for select to authenticated
  using ((select private.user_role()) in ('owner', 'finance', 'consultant'));
revoke insert, update, delete on public.recon_items, public.recon_item_log from anon, authenticated;
grant select on public.recon_items, public.recon_item_log to authenticated, service_role;

-- 처리 상태 바꾸기 (여러 건 한 번에). p_status = 'open' 이면 기록을 지워 미처리로 되돌림
-- p_items: [{item_key, source, store_code, snapshot}]
create or replace function public.set_recon_status(p_items jsonb, p_status text, p_memo text)
returns int language plpgsql security definer set search_path = ''
as $$
declare v_email text; v_n int;
begin
  if coalesce(private.user_role(), '') not in ('owner', 'finance') then
    raise exception '대사 처리 권한이 없습니다 (경영관리·경리만 가능)' using errcode = '42501';
  end if;
  if p_status not in ('open', 'in_progress', 'resolved', 'accepted') then
    raise exception '알 수 없는 상태: %', p_status using errcode = 'P0001';
  end if;
  if p_status = 'accepted' and coalesce(btrim(p_memo), '') = '' then
    raise exception '예외 인정은 사유(메모)를 적어야 합니다' using errcode = 'P0001';
  end if;
  select email into v_email from auth.users where id = auth.uid();

  if p_status = 'open' then
    delete from public.recon_items where item_key in (select r->>'item_key' from jsonb_array_elements(p_items) r);
  else
    insert into public.recon_items as x (item_key, source, store_code, status, memo, snapshot, updated_by_email, updated_at)
    select r->>'item_key', r->>'source', nullif(r->>'store_code', ''), p_status, nullif(btrim(p_memo), ''),
           r->'snapshot', v_email, now()
      from jsonb_array_elements(p_items) r
    on conflict (item_key) do update
       set status = excluded.status,
           memo = coalesce(excluded.memo, x.memo),       -- 메모 없이 상태만 바꾸면 이전 메모 유지
           snapshot = coalesce(excluded.snapshot, x.snapshot),
           updated_by_email = excluded.updated_by_email, updated_at = now();
  end if;
  insert into public.recon_item_log (item_key, status, memo, by_email)
  select r->>'item_key', p_status, nullif(btrim(p_memo), ''), v_email from jsonb_array_elements(p_items) r;
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke all on function public.set_recon_status(jsonb, text, text) from public, anon;
grant execute on function public.set_recon_status(jsonb, text, text) to authenticated, service_role;

-- 2) 매입 대금 지급 대사 -----------------------------------------------------------
--   세금계산서(매입처별 결제 주기로 계산한 지급 예정일) ↔ 그 지점 계좌에서 매입처 통장표시명으로 나간 출금
--   지급 예정일마다: [예정일-3일, 다음 예정일-3일) 사이의 출금을 그 회차 지급으로 봄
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
), dated as (
  select inv.*,
         case when roll_back
              then (select max(c.cal_date) from cal c where c.is_business_day and c.cal_date <= inv.base_date)
              else (select min(c.cal_date) from cal c where c.is_business_day and c.cal_date >= inv.base_date)
         end as pay_date
    from inv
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

-- 3) 예외 목록 (원본, private) -------------------------------------------------------
create or replace view private.v_recon_exceptions with (security_invoker = true) as
with asof as (select public.data_as_of() as d),
ch(code, label) as (values ('cash', '현금'), ('local_currency', '지역화폐'), ('delivery', '배달앱'))
-- 카드 정산 (승인 ↔ 카드사 정산내역)
select 'card:' || r.store_code || ':' || r.approval_date || ':' || r.card_company as item_key,
       'card_settle' as source, r.store_code, r.approval_date as event_date,
       case r.status when 'missing' then '카드 정산 누락' when 'late' then '카드 입금 지연'
                     when 'fee_mismatch' then '카드 수수료 차이' else '카드 정산 금액 차이' end as title,
       r.card_company_name || ' · 승인일 ' || r.approval_date
         || case r.status
              when 'missing' then ' · 입금 예정일 ' || r.expected_deposit_date || '이 지났는데 정산내역 없음'
              when 'late' then ' · 예정 ' || r.expected_deposit_date || ' → 실제 ' || r.deposit_date
                               || ' (' || (r.deposit_date - r.expected_deposit_date) || '일 늦음)'
              when 'fee_mismatch' then ' · 실제 ' || round(r.actual_rate * 100, 2) || '% / 계약 ' || round(r.contract_rate * 100, 2) || '%'
              else ' · 정산 매출금액이 순승인액과 다름' end as detail,
       case r.status when 'fee_mismatch' then round(r.sales_amount * r.contract_rate) else r.net_amount end::bigint as expected,
       case r.status when 'missing' then 0 when 'fee_mismatch' then r.fee_amount else r.sales_amount end::bigint as actual,
       case r.status when 'missing' then -r.net_amount when 'fee_mismatch' then r.fee_excess
                     when 'late' then 0 else r.sales_amount - r.net_amount end::bigint as diff
  from public.v_card_reconciliation r
 where r.status in ('missing', 'late', 'fee_mismatch', 'amount_mismatch')
   and r.approval_date > (select d from asof) - 90
union all
-- 카드 입금 (카드사 정산내역 ↔ 통장 실입금)
select 'carddep:' || m.store_code || ':' || m.deposit_date || ':' || m.card_company,
       'card_deposit', m.store_code, m.deposit_date,
       case when m.banked = 0 then '카드 대금 미입금' when m.settled = 0 then '정산내역 없는 카드 입금' else '카드 입금액 차이' end,
       coalesce(cc.name, m.card_company) || ' · 입금일 ' || m.deposit_date,
       m.settled, m.banked, m.diff
  from private.v_card_deposit_match m
  left join public.card_companies cc on cc.code = m.card_company
 where m.diff <> 0 and m.deposit_date > (select d from asof) - 90
union all
-- 현금·지역화폐·배달앱 입금 (POS ↔ 통장, 주 단위)
select 'rcpt:' || r.store_code || ':' || r.channel || ':' || r.week_start,
       'receipt', r.store_code, r.week_start,
       ch.label || case when r.diff < 0 then ' 입금 부족' else ' 입금 초과' end,
       r.week_start || ' 주 · 차이 ' || round(r.diff_rate * 100, 1) || '%',
       r.expected_amount, r.actual_amount, r.diff
  from private.v_receipt_reconciliation r
  join ch on ch.code = r.channel
 where abs(coalesce(r.diff_rate, 1)) > 0.05 and abs(r.diff) >= 10000
   and r.week_start > (select d from asof) - 182
union all
-- 매입 대금 (세금계산서 ↔ 통장 출금)
select 'vpay:' || v.store_code || ':' || v.vendor_id || ':' || v.pay_date,
       'vendor_pay', v.store_code, v.pay_date,
       case when v.actual = 0 then '매입 대금 미지급' when v.diff < 0 then '매입 대금 덜 지급' else '매입 대금 더 지급' end,
       v.vendor_name || ' · 지급 예정일 ' || v.pay_date || ' · 계산서 ' || v.n_invoices || '건'
         || coalesce(' · 마지막 출금 ' || v.last_paid, ''),
       v.expected, v.actual, v.diff
  from private.v_vendor_payment_match v
 where abs(v.diff) > 10
union all
-- 중복 지급 (같은 날·같은 거래처·같은 금액 2회 이상)
select 'dup:' || d.account_id || ':' || d.tx_date || ':' || d.counterparty || ':' || d.amount,
       'duplicate', d.store_code, d.tx_date,
       '중복 지급 의심',
       d.counterparty || ' · ' || d.account_alias || ' · 같은 금액 ' || d.times || '회',
       d.amount, d.amount * d.times, d.amount * (d.times - 1)
  from private.v_duplicate_payments d
 where d.tx_date > (select d2.d from asof d2) - 180
union all
-- 고정비 이상 (전년 동월 대비 1.5배 초과)
select 'fixed:' || f.fixed_cost_id || ':' || f.month,
       'fixed_cost', f.store_code, f.month,
       '고정비 급증',
       f.name || ' · ' || to_char(f.month, 'YYYY-MM') || ' · 전년 동월의 ' || round(f.yoy_ratio, 2) || '배',
       f.ly_paid_amount, f.paid_amount, f.paid_amount - f.ly_paid_amount
  from private.v_fixed_cost_check f
 where f.is_abnormal and f.month > (select d from asof) - 365;
comment on view private.v_recon_exceptions is '대사 예외 목록 (원천별 계산 결과)';

-- 4) 공개 뷰: 예외 + 처리 상태 (경영관리·경리·분석가만 행 반환) -----------------------------
create or replace view public.v_recon_items with (security_invoker = true) as
select e.*, coalesce(r.status, 'open') as status, r.memo, r.updated_by_email, r.updated_at
  from private.v_recon_exceptions e
  left join public.recon_items r on r.item_key = e.item_key
 where current_user in ('postgres', 'service_role')
    or (select private.user_role()) in ('owner', 'finance', 'consultant');
comment on view public.v_recon_items is '대사 업무: 예외 건 + 처리 상태 (status=open 은 미처리)';

create or replace view public.v_vendor_payment_match with (security_invoker = true) as
select * from private.v_vendor_payment_match
 where current_user in ('postgres', 'service_role')
    or (select private.user_role()) in ('owner', 'finance', 'consultant');

revoke all on public.v_recon_items, public.v_vendor_payment_match from public, anon;
grant select on public.v_recon_items, public.v_vendor_payment_match to authenticated, service_role;
revoke all on private.v_recon_exceptions, private.v_vendor_payment_match from public, anon;
grant select on private.v_recon_exceptions, private.v_vendor_payment_match to authenticated, service_role;

notify pgrst, 'reload schema';
