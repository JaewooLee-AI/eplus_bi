-- =====================================================================
-- 014. 매입처 등록·수정·사용 중지
--   - 매입처 마스터(vendors)는 이 파일의 함수로만 바꾼다 (경영관리·경리).
--   - 등록·수정하면 그 자리에서
--       (1) 사업자번호가 같은 '미연결' 매입 세금계산서를 이 매입처에 연결 (모든 지점)
--       (2) 통장 표시명(bank_label)으로 출금 분류 규칙을 만들고(선택) 미분류 출금을 다시 분류
--   - 변경 이력: vendor_admin_log
--   - 화면 보조 뷰: v_vendor_overview (매입처별 실적), v_vendor_candidates (미등록 거래처 후보)
-- SQL Editor 에서 한 번 실행 (013 이후).
-- =====================================================================

-- 1) id 자동 채번 ----------------------------------------------------------------
create sequence if not exists public.vendors_id_seq owned by public.vendors.id;
select setval('public.vendors_id_seq', greatest((select coalesce(max(id), 0) from public.vendors), 200));
alter table public.vendors alter column id set default nextval('public.vendors_id_seq');
grant usage, select on sequence public.vendors_id_seq to service_role;

-- 사업자번호(숫자만) 중복 금지
create unique index if not exists vendors_biz_no_digits_key
  on public.vendors ((regexp_replace(biz_no, '\D', '', 'g')));

-- 2) 변경 이력 -------------------------------------------------------------------
create table if not exists public.vendor_admin_log (
  id         bigint generated always as identity primary key,
  vendor_id  int not null,
  action     text not null,                 -- create | update | activate | deactivate
  before     jsonb,
  after      jsonb,
  note       text,                          -- 연결된 세금계산서 수·규칙 등 결과 요약
  by_email   text,
  at         timestamptz not null default now()
);
create index if not exists vendor_admin_log_at on public.vendor_admin_log (at desc);
alter table public.vendor_admin_log enable row level security;
drop policy if exists "exec_read" on public.vendor_admin_log;
create policy "exec_read" on public.vendor_admin_log for select to authenticated
  using ((select private.user_role()) in ('owner', 'finance', 'consultant'));
revoke all on public.vendor_admin_log from public, anon, authenticated;
grant select on public.vendor_admin_log to authenticated, service_role;

-- 3) 등록·수정 -------------------------------------------------------------------
--   p_id null → 새로 등록, 값 있음 → 수정
--   p_payment_day: monthly = 지급일(1~31), weekly·semimonthly = 무시 (weekly 는 0=월요일 저장)
--   p_add_rule: 통장 표시명으로 출금 분류 규칙이 없으면 새로 만든다
create or replace function public.save_vendor(
  p_id int, p_name text, p_bank_label text, p_biz_no text, p_category text,
  p_tax_type text, p_payment_cycle text, p_payment_day int, p_add_rule boolean default true)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_email text; v_digits text; v_biz text; v_name text; v_label text; v_day int;
  v_old public.vendors; v_new public.vendors; v_id int;
  v_relinked int := 0; v_rule_id int; v_rules_upd int := 0; v_tx_upd int := 0; v_etl jsonb; v_inv_cnt int;
  v_pattern text; v_dup text;
begin
  if coalesce(private.user_role(), '') not in ('owner', 'finance') then
    raise exception '매입처 등록 권한이 없습니다 (경영관리·경리만 가능)' using errcode = '42501';
  end if;

  v_name  := btrim(coalesce(p_name, ''));
  v_label := btrim(coalesce(p_bank_label, ''));
  v_digits := regexp_replace(coalesce(p_biz_no, ''), '\D', '', 'g');
  if v_name = '' then raise exception '상호를 입력하세요' using errcode = 'P0001'; end if;
  if length(v_name) > 60 then raise exception '상호는 60자까지 입력할 수 있습니다' using errcode = 'P0001'; end if;
  if v_label = '' then raise exception '통장 표시명을 입력하세요 (출금 때 통장에 찍히는 이름)' using errcode = 'P0001'; end if;
  if length(v_label) > 40 then raise exception '통장 표시명은 40자까지 입력할 수 있습니다' using errcode = 'P0001'; end if;
  if length(v_digits) <> 10 then raise exception '사업자등록번호는 숫자 10자리입니다' using errcode = 'P0001'; end if;
  v_biz := substr(v_digits, 1, 3) || '-' || substr(v_digits, 4, 2) || '-' || substr(v_digits, 6, 5);
  if not exists (select 1 from public.pos_categories where code = p_category) then
    raise exception '알 수 없는 품목군: %', p_category using errcode = 'P0001';
  end if;
  if p_tax_type not in ('taxable', 'exempt') then
    raise exception '과세 구분은 과세 또는 면세입니다' using errcode = 'P0001';
  end if;
  if p_payment_cycle = 'monthly' then
    if p_payment_day is null or p_payment_day not between 1 and 31 then
      raise exception '월 1회 지급은 지급일(1~31일)을 정해야 합니다' using errcode = 'P0001';
    end if;
    v_day := p_payment_day;
  elsif p_payment_cycle = 'weekly' then
    v_day := 0;   -- 지급 예정(v_payment_schedule)은 주 1회 = 다음 주 월요일로 계산

  elsif p_payment_cycle = 'semimonthly' then
    v_day := null;
  else
    raise exception '지급 주기는 주 1회·월 2회·월 1회 중 하나입니다' using errcode = 'P0001';
  end if;

  select name into v_dup from public.vendors
   where regexp_replace(biz_no, '\D', '', 'g') = v_digits and id is distinct from p_id;
  if v_dup is not null then
    raise exception '같은 사업자번호로 이미 등록된 매입처가 있습니다: %', v_dup using errcode = 'P0001';
  end if;

  select email into v_email from auth.users where id = auth.uid();

  if p_id is null then
    insert into public.vendors (name, bank_label, biz_no, category, tax_type, payment_cycle, payment_day, is_active)
    values (v_name, v_label, v_biz, p_category, p_tax_type, p_payment_cycle, v_day, true)
    returning * into v_new;
  else
    select * into v_old from public.vendors where id = p_id for update;
    if not found then raise exception '매입처를 찾을 수 없습니다 (id %)', p_id using errcode = 'P0001'; end if;
    if regexp_replace(v_old.biz_no, '\D', '', 'g') <> v_digits then
      select count(*) into v_inv_cnt from public.tax_invoices where vendor_id = p_id;
      if v_inv_cnt > 0 then
        raise exception '세금계산서 %건이 연결된 매입처라 사업자번호를 바꿀 수 없습니다. 새 매입처로 등록하세요.', v_inv_cnt
          using errcode = 'P0001';
      end if;
    end if;
    update public.vendors
       set name = v_name, bank_label = v_label, biz_no = v_biz, category = p_category, tax_type = p_tax_type,
           payment_cycle = p_payment_cycle, payment_day = v_day
     where id = p_id
    returning * into v_new;

    -- 품목군이 바뀌면 이 매입처 규칙·규칙으로 분류된 출금의 계정도 따라 바꾼다 (수동 분류는 그대로)
    if v_old.category <> v_new.category then
      update public.classification_rules set category_code = 'cogs_' || v_new.category
       where vendor_id = v_new.id and category_code like 'cogs\_%';
      get diagnostics v_rules_upd = row_count;
      update public.bank_transactions set category_code = 'cogs_' || v_new.category, classified_at = now()
       where vendor_id = v_new.id and classified_by = 'rule' and category_code like 'cogs\_%';
      get diagnostics v_tx_upd = row_count;
    end if;
    -- 통장 표시명이 바뀌면 예전 이름으로 만든 규칙의 패턴도 바꾼다
    if v_old.bank_label <> v_new.bank_label then
      update public.classification_rules
         set pattern = replace(replace(replace(v_new.bank_label, '\', '\\'), '%', '\%'), '_', '\_')
       where vendor_id = v_new.id and match_field = 'counterparty'
         and pattern = replace(replace(replace(v_old.bank_label, '\', '\\'), '%', '\%'), '_', '\_');
    end if;
  end if;
  v_id := v_new.id;

  -- (1) 미연결 매입 세금계산서 연결 (모든 지점)
  update public.tax_invoices t set vendor_id = v_id
   where t.vendor_id is null and t.direction = 'purchase'
     and regexp_replace(t.counterparty_biz_no, '\D', '', 'g') = v_digits;
  get diagnostics v_relinked = row_count;

  -- (2) 출금 분류 규칙 (통장 표시명과 똑같은 거래처명 · 출금 → 매입-품목군)
  if p_add_rule then
    v_pattern := replace(replace(replace(v_label, '\', '\\'), '%', '\%'), '_', '\_');
    if not exists (select 1 from public.classification_rules
                    where match_field = 'counterparty' and pattern = v_pattern and is_active) then
      insert into public.classification_rules (priority, match_field, pattern, direction, category_code, vendor_id, is_active, note)
      values (30, 'counterparty', v_pattern, 'out', 'cogs_' || v_new.category, v_id, true, '매입처 등록 화면에서 추가')
      returning id into v_rule_id;
    end if;
  end if;
  if v_rule_id is not null or v_rules_upd > 0 then
    v_etl := public.run_etl(false);
  end if;

  insert into public.vendor_admin_log (vendor_id, action, before, after, note, by_email)
  values (v_id, case when p_id is null then 'create' else 'update' end,
          case when p_id is null then null else to_jsonb(v_old) end, to_jsonb(v_new),
          concat_ws(' · ',
            case when v_relinked > 0 then '세금계산서 ' || v_relinked || '건 연결' end,
            case when v_rule_id is not null then '출금 분류 규칙 추가(' || coalesce((v_etl->>'rule_rows'), '0') || '건 분류)' end,
            case when v_tx_upd > 0 then '출금 ' || v_tx_upd || '건 계정 변경' end),
          v_email);

  return jsonb_build_object('id', v_id, 'relinked', v_relinked, 'rule_id', v_rule_id,
                            'classified', coalesce((v_etl->>'rule_rows')::int, 0),
                            'rules_updated', v_rules_upd, 'tx_recategorized', v_tx_upd);
end $$;
revoke all on function public.save_vendor(int, text, text, text, text, text, text, int, boolean) from public, anon;
grant execute on function public.save_vendor(int, text, text, text, text, text, text, int, boolean) to authenticated;

-- 4) 사용 중지·재개 ---------------------------------------------------------------
--   중지해도 과거 세금계산서·출금 연결은 그대로 (보고서 숫자 유지). 이 매입처의 분류 규칙만 멈춘다.
create or replace function public.set_vendor_active(p_id int, p_active boolean)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_email text; v_old public.vendors; v_rules int;
begin
  if coalesce(private.user_role(), '') not in ('owner', 'finance') then
    raise exception '매입처 변경 권한이 없습니다 (경영관리·경리만 가능)' using errcode = '42501';
  end if;
  select * into v_old from public.vendors where id = p_id for update;
  if not found then raise exception '매입처를 찾을 수 없습니다 (id %)', p_id using errcode = 'P0001'; end if;
  if v_old.is_active = p_active then
    return jsonb_build_object('id', p_id, 'changed', false, 'rules', 0);
  end if;
  update public.vendors set is_active = p_active where id = p_id;
  update public.classification_rules set is_active = p_active where vendor_id = p_id;
  get diagnostics v_rules = row_count;
  if p_active then perform public.run_etl(false); end if;

  select email into v_email from auth.users where id = auth.uid();
  insert into public.vendor_admin_log (vendor_id, action, before, after, note, by_email)
  values (p_id, case when p_active then 'activate' else 'deactivate' end,
          to_jsonb(v_old), to_jsonb(v_old) || jsonb_build_object('is_active', p_active),
          case when v_rules > 0 then '분류 규칙 ' || v_rules || '개 ' || case when p_active then '다시 사용' else '중지' end end,
          v_email);
  return jsonb_build_object('id', p_id, 'changed', true, 'rules', v_rules);
end $$;
revoke all on function public.set_vendor_active(int, boolean) from public, anon;
grant execute on function public.set_vendor_active(int, boolean) to authenticated;

-- 5) 화면 보조 뷰 -----------------------------------------------------------------
-- 매입처별 실적 (최근 90일 = 기준일 기준)
create or replace view private.v_vendor_overview with (security_invoker = true) as
with asof as (select public.data_as_of() as d)
select v.id, v.name, v.bank_label, v.biz_no, v.category, v.tax_type, v.payment_cycle, v.payment_day, v.is_active,
       coalesce(i.inv_cnt, 0)        as invoice_count,
       coalesce(i.inv_amt_90d, 0)    as invoice_amount_90d,
       i.last_issue_date,
       i.stores,
       coalesce(b.paid_90d, 0)       as paid_90d,
       b.last_paid_date,
       coalesce(r.rule_cnt, 0)       as rule_count
  from public.vendors v
  left join lateral (
    select count(*) as inv_cnt,
           sum(total_amount) filter (where issue_date > (select d from asof) - 90) as inv_amt_90d,
           max(issue_date) as last_issue_date,
           array_agg(distinct store_code order by store_code) as stores
      from public.tax_invoices where vendor_id = v.id and direction = 'purchase'
  ) i on true
  left join lateral (
    select sum(withdrawal) filter (where tx_date > (select d from asof) - 90) as paid_90d,
           max(tx_date) as last_paid_date
      from public.bank_transactions where vendor_id = v.id and withdrawal > 0
  ) b on true
  left join lateral (
    select count(*) as rule_cnt from public.classification_rules where vendor_id = v.id and is_active
  ) r on true;

-- 미등록 거래처 후보: 매입처에 연결되지 않은 매입 세금계산서를 사업자번호별로 묶음
create or replace view private.v_vendor_candidates with (security_invoker = true) as
select regexp_replace(counterparty_biz_no, '\D', '', 'g') as biz_digits,
       (array_agg(counterparty_biz_no order by issue_date desc))[1] as biz_no,
       (array_agg(counterparty_name order by issue_date desc))[1]  as name,
       (array_agg(item_name order by issue_date desc))[1]          as item_name,
       bool_or(doc_type = 'tax_invoice')                           as has_tax_invoice,
       bool_or(doc_type = 'invoice')                               as has_invoice,
       count(*)                                                    as invoice_count,
       sum(total_amount)                                           as total_amount,
       min(issue_date)                                             as first_date,
       max(issue_date)                                             as last_date,
       array_agg(distinct store_code order by store_code)          as stores
  from public.tax_invoices
 where vendor_id is null and direction = 'purchase'
 group by 1;

create or replace view public.v_vendor_overview with (security_invoker = true) as
select * from private.v_vendor_overview
 where current_user in ('postgres', 'service_role')
    or (select private.user_role()) in ('owner', 'finance', 'consultant');
create or replace view public.v_vendor_candidates with (security_invoker = true) as
select * from private.v_vendor_candidates
 where current_user in ('postgres', 'service_role')
    or (select private.user_role()) in ('owner', 'finance', 'consultant');

revoke all on public.v_vendor_overview, public.v_vendor_candidates from public, anon;
grant select on public.v_vendor_overview, public.v_vendor_candidates to authenticated, service_role;
revoke all on private.v_vendor_overview, private.v_vendor_candidates from public, anon;
grant select on private.v_vendor_overview, private.v_vendor_candidates to authenticated, service_role;

notify pgrst, 'reload schema';
