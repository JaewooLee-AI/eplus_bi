-- =====================================================================
-- 015. 고정비 등록·수정·해지
--   - 고정비 목록(fixed_costs)은 이 파일의 함수로만 바꾼다 (경영관리·경리).
--   - 해지(is_active=false)하면 지급 예정에서 빠지고, 지난 지급 내역 점검(v_fixed_cost_check)은 그대로 남는다.
--   - 저장할 때 통장 적요명으로 출금 분류 규칙이 없으면(선택) 규칙을 만들고 미분류 출금을 다시 분류
--   - 변경 이력: fixed_cost_admin_log
--   - 화면 보조 뷰: v_fixed_cost_candidates (매달 나가는데 고정비에 없는 출금)
-- SQL Editor 에서 한 번 실행 (014 이후).
-- =====================================================================

-- 1) 컬럼·채번 ---------------------------------------------------------------------
alter table public.fixed_costs add column if not exists is_active boolean not null default true;
alter table public.fixed_costs add column if not exists note text;
create sequence if not exists public.fixed_costs_id_seq owned by public.fixed_costs.id;
select setval('public.fixed_costs_id_seq', greatest((select coalesce(max(id), 0) from public.fixed_costs), 100));
alter table public.fixed_costs alter column id set default nextval('public.fixed_costs_id_seq');
grant usage, select on sequence public.fixed_costs_id_seq to service_role;

-- 같은 계좌·같은 적요명은 한 항목만 (지급 점검이 계좌+적요명으로 합산하므로)
create unique index if not exists fixed_costs_account_counterparty_key on public.fixed_costs (account_id, counterparty);

-- 2) 변경 이력 ---------------------------------------------------------------------
create table if not exists public.fixed_cost_admin_log (
  id             bigint generated always as identity primary key,
  fixed_cost_id  int not null,
  action         text not null,              -- create | update | activate | deactivate
  before         jsonb,
  after          jsonb,
  note           text,
  by_email       text,
  at             timestamptz not null default now()
);
create index if not exists fixed_cost_admin_log_at on public.fixed_cost_admin_log (at desc);
alter table public.fixed_cost_admin_log enable row level security;
drop policy if exists "exec_read" on public.fixed_cost_admin_log;
create policy "exec_read" on public.fixed_cost_admin_log for select to authenticated
  using ((select private.user_role()) in ('owner', 'finance', 'consultant'));
revoke all on public.fixed_cost_admin_log from public, anon, authenticated;
grant select on public.fixed_cost_admin_log to authenticated, service_role;

-- 3) 등록·수정 ---------------------------------------------------------------------
--   p_id null → 새로 등록. p_add_rule: 이 적요명에 맞는 출금 분류 규칙이 하나도 없으면 새로 만든다
create or replace function public.save_fixed_cost(
  p_id int, p_store text, p_account_id int, p_name text, p_category text, p_counterparty text,
  p_amount bigint, p_pay_day int, p_is_variable boolean, p_note text, p_add_rule boolean default true)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_email text; v_name text; v_cp text; v_note text; v_pattern text; v_dup text;
  v_old public.fixed_costs; v_new public.fixed_costs;
  v_rule_id int; v_rule_cat text; v_rules_upd int := 0; v_tx_upd int := 0; v_etl jsonb; v_paid int;
begin
  if coalesce(private.user_role(), '') not in ('owner', 'finance') then
    raise exception '고정비 등록 권한이 없습니다 (경영관리·경리만 가능)' using errcode = '42501';
  end if;
  v_name := btrim(coalesce(p_name, ''));
  v_cp   := btrim(coalesce(p_counterparty, ''));
  v_note := nullif(btrim(coalesce(p_note, '')), '');
  if v_name = '' then raise exception '항목명을 입력하세요' using errcode = 'P0001'; end if;
  if length(v_name) > 40 then raise exception '항목명은 40자까지 입력할 수 있습니다' using errcode = 'P0001'; end if;
  if v_cp = '' then raise exception '통장 적요명을 입력하세요 (출금 때 통장에 찍히는 이름)' using errcode = 'P0001'; end if;
  if length(v_cp) > 40 then raise exception '통장 적요명은 40자까지 입력할 수 있습니다' using errcode = 'P0001'; end if;
  if v_note is not null and length(v_note) > 200 then raise exception '메모는 200자까지 입력할 수 있습니다' using errcode = 'P0001'; end if;
  if p_amount is null or p_amount <= 0 or p_amount > 10000000000 then
    raise exception '기준 금액을 1원 이상으로 입력하세요' using errcode = 'P0001';
  end if;
  if p_pay_day is null or p_pay_day not between 1 and 31 then
    raise exception '지급일은 1~31일입니다 (말일은 31)' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.stores where code = p_store) then
    raise exception '알 수 없는 지점: %', p_store using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.bank_accounts where id = p_account_id and store_code = p_store) then
    raise exception '출금 계좌가 그 지점의 계좌가 아닙니다' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.account_categories
                  where code = p_category and grp in ('opex', 'non_operating') and flow = 'out'
                    and code not in ('payroll', 'social_ins')) then
    raise exception '고정비 계정으로 쓸 수 없는 계정입니다: %', p_category using errcode = 'P0001';
  end if;
  select name into v_dup from public.fixed_costs
   where account_id = p_account_id and counterparty = v_cp and id is distinct from p_id;
  if v_dup is not null then
    raise exception '같은 계좌에 같은 적요명으로 이미 등록된 고정비가 있습니다: %', v_dup using errcode = 'P0001';
  end if;

  select email into v_email from auth.users where id = auth.uid();

  if p_id is null then
    insert into public.fixed_costs (store_code, name, category_code, counterparty, amount, pay_day, account_id, is_variable, is_active, note)
    values (p_store, v_name, p_category, v_cp, p_amount, p_pay_day, p_account_id, coalesce(p_is_variable, false), true, v_note)
    returning * into v_new;
  else
    select * into v_old from public.fixed_costs where id = p_id for update;
    if not found then raise exception '고정비를 찾을 수 없습니다 (id %)', p_id using errcode = 'P0001'; end if;
    update public.fixed_costs
       set store_code = p_store, name = v_name, category_code = p_category, counterparty = v_cp, amount = p_amount,
           pay_day = p_pay_day, account_id = p_account_id, is_variable = coalesce(p_is_variable, false), note = v_note
     where id = p_id
    returning * into v_new;

    -- 계정이 바뀌면 이 적요명 규칙·규칙으로 분류된 출금도 따라 바꾼다 (수동 분류는 그대로)
    if v_old.category_code <> v_new.category_code then
      update public.classification_rules set category_code = v_new.category_code
       where match_field = 'counterparty' and is_active and category_code = v_old.category_code
         and v_new.counterparty ilike pattern;
      get diagnostics v_rules_upd = row_count;
      update public.bank_transactions set category_code = v_new.category_code, classified_at = now()
       where counterparty = v_new.counterparty and classified_by = 'rule' and category_code = v_old.category_code;
      get diagnostics v_tx_upd = row_count;
    end if;
  end if;

  -- 출금 분류 규칙: 이 적요명에 맞는 규칙이 이미 있으면 그대로, 없으면 추가
  select r.category_code into v_rule_cat
    from public.classification_rules r
   where r.is_active and r.match_field = 'counterparty' and r.direction in ('out', 'any')
     and v_cp ilike r.pattern
   order by r.priority, r.id limit 1;
  if p_add_rule and v_rule_cat is null then
    v_pattern := replace(replace(replace(v_cp, '\', '\\'), '%', '\%'), '_', '\_');
    insert into public.classification_rules (priority, match_field, pattern, direction, category_code, is_active, note)
    values (40, 'counterparty', v_pattern, 'out', v_new.category_code, true, '고정비 화면에서 추가')
    returning id into v_rule_id;
  end if;
  if v_rule_id is not null or v_rules_upd > 0 then
    v_etl := public.run_etl(false);
  end if;

  select count(*) into v_paid from public.bank_transactions
   where account_id = v_new.account_id and counterparty = v_new.counterparty and withdrawal > 0;

  insert into public.fixed_cost_admin_log (fixed_cost_id, action, before, after, note, by_email)
  values (v_new.id, case when p_id is null then 'create' else 'update' end,
          case when p_id is null then null else to_jsonb(v_old) end, to_jsonb(v_new),
          nullif(concat_ws(' · ',
            case when v_rule_id is not null then '출금 분류 규칙 추가(' || coalesce(v_etl->>'rule_rows', '0') || '건 분류)' end,
            case when v_rules_upd > 0 then '분류 규칙 ' || v_rules_upd || '개 계정 변경' end,
            case when v_tx_upd > 0 then '출금 ' || v_tx_upd || '건 계정 변경' end), ''),
          v_email);

  return jsonb_build_object('id', v_new.id, 'paid_rows', v_paid, 'rule_id', v_rule_id,
                            'rule_category', v_rule_cat,
                            'classified', coalesce((v_etl->>'rule_rows')::int, 0),
                            'rules_updated', v_rules_upd, 'tx_recategorized', v_tx_upd);
end $$;
revoke all on function public.save_fixed_cost(int, text, int, text, text, text, bigint, int, boolean, text, boolean) from public, anon;
grant execute on function public.save_fixed_cost(int, text, int, text, text, text, bigint, int, boolean, text, boolean) to authenticated;

-- 4) 해지·다시 사용 -------------------------------------------------------------------
--   해지: 지급 예정에서 빠짐. 분류 규칙은 다른 지점과 같이 쓰는 경우가 많아 그대로 둔다
create or replace function public.set_fixed_cost_active(p_id int, p_active boolean)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_email text; v_old public.fixed_costs;
begin
  if coalesce(private.user_role(), '') not in ('owner', 'finance') then
    raise exception '고정비 변경 권한이 없습니다 (경영관리·경리만 가능)' using errcode = '42501';
  end if;
  select * into v_old from public.fixed_costs where id = p_id for update;
  if not found then raise exception '고정비를 찾을 수 없습니다 (id %)', p_id using errcode = 'P0001'; end if;
  if v_old.is_active = p_active then return jsonb_build_object('id', p_id, 'changed', false); end if;
  update public.fixed_costs set is_active = p_active where id = p_id;
  select email into v_email from auth.users where id = auth.uid();
  insert into public.fixed_cost_admin_log (fixed_cost_id, action, before, after, by_email)
  values (p_id, case when p_active then 'activate' else 'deactivate' end,
          to_jsonb(v_old), to_jsonb(v_old) || jsonb_build_object('is_active', p_active), v_email);
  return jsonb_build_object('id', p_id, 'changed', true);
end $$;
revoke all on function public.set_fixed_cost_active(int, boolean) from public, anon;
grant execute on function public.set_fixed_cost_active(int, boolean) to authenticated;

-- 5) 지급 예정: 해지한 고정비 제외 (004 정의와 같고 fc_pay 에 is_active 조건만 추가) ---------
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

-- 6) 고정비 후보: 최근 6개월 중 4개월 이상, 한 달 2건 이하로 나간 출금인데 고정비·매입처에 없는 것 -------
create or replace view private.v_fixed_cost_candidates with (security_invoker = true) as
with asof as (select public.data_as_of() as d),
w as (
  select t.account_id, t.counterparty, t.tx_date, t.withdrawal, t.category_code
    from public.bank_transactions t
    left join public.account_categories c on c.code = t.category_code
   where t.withdrawal > 0
     and t.tx_date > (select d from asof) - interval '6 months'
     and t.vendor_id is null and t.transfer_group is null
     and (t.category_code is null
          or (c.grp in ('opex', 'non_operating', 'other') and t.category_code not in ('payroll', 'social_ins', 'loan_principal')))
     and t.counterparty not in ('현금인출')
     and not exists (select 1 from public.fixed_costs f where f.account_id = t.account_id and f.counterparty = t.counterparty)
     and not exists (select 1 from public.vendors v where v.bank_label = t.counterparty)
), g as (
  select account_id, counterparty,
         count(distinct date_trunc('month', tx_date)) as months,
         count(*)                                     as tx_count,
         round(avg(withdrawal))::bigint               as avg_amount,
         min(withdrawal)                              as min_amount,
         max(withdrawal)                              as max_amount,
         mode() within group (order by extract(day from tx_date)::int) as usual_day,
         mode() within group (order by category_code) as category_code,
         max(tx_date)                                 as last_date
    from w group by 1, 2
)
select g.*, a.store_code, a.alias as account_alias,
       (select g2.withdrawal from public.bank_transactions g2
         where g2.account_id = g.account_id and g2.counterparty = g.counterparty and g2.withdrawal > 0
         order by g2.tx_date desc, g2.id desc limit 1) as last_amount
  from g join public.bank_accounts a on a.id = g.account_id
 where g.months >= 4 and g.tx_count <= g.months * 2;

create or replace view public.v_fixed_cost_candidates with (security_invoker = true) as
select * from private.v_fixed_cost_candidates
 where current_user in ('postgres', 'service_role')
    or (select private.user_role()) in ('owner', 'finance', 'consultant');
revoke all on public.v_fixed_cost_candidates from public, anon;
grant select on public.v_fixed_cost_candidates to authenticated, service_role;
revoke all on private.v_fixed_cost_candidates from public, anon;
grant select on private.v_fixed_cost_candidates to authenticated, service_role;

notify pgrst, 'reload schema';
