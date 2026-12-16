-- =====================================================================
-- 011 데이터 업로드 (3) — 카드 승인내역 · 카드 정산(입금)내역
--   - 단위: 지점 × 승인일 × 카드사 (건별 파일은 화면에서 합쳐서 보냄)
--   - POS 와 같은 방식: 같은 키는 값이 같으면 '중복', 다르면 '변경'(이전 값 보관), 되돌리면 복원
--   - id 는 기존 데이터가 직접 넣은 값이라 시퀀스를 만들어 이어 붙임
-- SQL Editor 에서 한 번 실행 (010 이후).
-- =====================================================================

-- 1) 업로드 이력 종류 확장 ---------------------------------------------------
alter table public.upload_batches drop constraint if exists upload_batches_kind_check;
alter table public.upload_batches
  add constraint upload_batches_kind_check
  check (kind in ('bank', 'pos_payment', 'pos_category', 'card_approval', 'card_settlement'));

alter table public.card_approvals   add column if not exists upload_batch_id bigint references public.upload_batches(id);
alter table public.card_settlements add column if not exists upload_batch_id bigint references public.upload_batches(id);

create sequence if not exists public.card_approvals_id_seq owned by public.card_approvals.id;
create sequence if not exists public.card_settlements_id_seq owned by public.card_settlements.id;
select setval('public.card_approvals_id_seq',   coalesce((select max(id) from public.card_approvals), 0) + 1, false);
select setval('public.card_settlements_id_seq', coalesce((select max(id) from public.card_settlements), 0) + 1, false);
alter table public.card_approvals   alter column id set default nextval('public.card_approvals_id_seq');
alter table public.card_settlements alter column id set default nextval('public.card_settlements_id_seq');

-- 2) 카드 승인내역 -----------------------------------------------------------
-- p_rows: [{approval_date, card_company, approval_count, approval_amount, cancel_amount}]
create or replace function public.upload_card_approval(
  p_store text, p_file_name text, p_file_sha256 text, p_storage_path text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_email text := private.upload_guard('card_approval', p_store, p_file_sha256);
  v_batch bigint; v_total int; v_ins int; v_upd int; v_from date; v_to date;
begin
  create temp table pg_temp._ca on commit drop as
  select (r->>'approval_date')::date as approval_date,
         r->>'card_company' as card_company,
         (r->>'approval_count')::int as approval_count,
         (r->>'approval_amount')::bigint as approval_amount,
         (r->>'cancel_amount')::bigint as cancel_amount
    from jsonb_array_elements(p_rows) r;
  select count(*), min(approval_date), max(approval_date) into v_total, v_from, v_to from pg_temp._ca;
  if v_total = 0 then raise exception '올릴 승인내역이 없습니다' using errcode = 'P0001'; end if;

  insert into public.upload_batches (kind, store_code, file_name, file_sha256, storage_path, period_from, period_to,
                                     rows_total, uploaded_by_email)
  values ('card_approval', p_store, p_file_name, p_file_sha256, p_storage_path, v_from, v_to, v_total, v_email)
  returning id into v_batch;

  insert into public.upload_prior_rows (batch_id, tbl, row_data)
  select v_batch, 'card_approvals', to_jsonb(a)
    from public.card_approvals a
    join pg_temp._ca u on u.approval_date = a.approval_date and u.card_company = a.card_company
   where a.store_code = p_store
     and (a.approval_count, a.approval_amount, a.cancel_amount)
         is distinct from (u.approval_count, u.approval_amount, u.cancel_amount);
  get diagnostics v_upd = row_count;

  insert into public.card_approvals as a (store_code, approval_date, card_company, approval_count, approval_amount,
                                          cancel_amount, upload_batch_id)
  select p_store, approval_date, card_company, approval_count, approval_amount, cancel_amount, v_batch from pg_temp._ca
  on conflict (store_code, approval_date, card_company) do update
     set approval_count = excluded.approval_count, approval_amount = excluded.approval_amount,
         cancel_amount = excluded.cancel_amount, upload_batch_id = excluded.upload_batch_id
   where (a.approval_count, a.approval_amount, a.cancel_amount)
         is distinct from (excluded.approval_count, excluded.approval_amount, excluded.cancel_amount);

  select count(*) into v_ins from public.card_approvals where upload_batch_id = v_batch;
  v_ins := v_ins - v_upd;
  update public.upload_batches
     set rows_inserted = v_ins, rows_updated = v_upd, rows_duplicate = v_total - v_ins - v_upd
   where id = v_batch;
  return jsonb_build_object('batch_id', v_batch, 'total', v_total, 'inserted', v_ins, 'updated', v_upd,
                            'duplicate', v_total - v_ins - v_upd, 'from', v_from, 'to', v_to);
end $$;

-- 3) 카드 정산(입금)내역 -------------------------------------------------------
-- p_rows: [{approval_date, card_company, deposit_date, sales_amount, fee_amount, deposit_amount}]
create or replace function public.upload_card_settlement(
  p_store text, p_file_name text, p_file_sha256 text, p_storage_path text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_email text := private.upload_guard('card_settlement', p_store, p_file_sha256);
  v_batch bigint; v_total int; v_ins int; v_upd int; v_from date; v_to date;
begin
  create temp table pg_temp._cs on commit drop as
  select (r->>'approval_date')::date as approval_date,
         r->>'card_company' as card_company,
         (r->>'deposit_date')::date as deposit_date,
         (r->>'sales_amount')::bigint as sales_amount,
         (r->>'fee_amount')::bigint as fee_amount,
         (r->>'deposit_amount')::bigint as deposit_amount
    from jsonb_array_elements(p_rows) r;
  select count(*), min(approval_date), max(approval_date) into v_total, v_from, v_to from pg_temp._cs;
  if v_total = 0 then raise exception '올릴 정산내역이 없습니다' using errcode = 'P0001'; end if;

  insert into public.upload_batches (kind, store_code, file_name, file_sha256, storage_path, period_from, period_to,
                                     rows_total, uploaded_by_email)
  values ('card_settlement', p_store, p_file_name, p_file_sha256, p_storage_path, v_from, v_to, v_total, v_email)
  returning id into v_batch;

  insert into public.upload_prior_rows (batch_id, tbl, row_data)
  select v_batch, 'card_settlements', to_jsonb(s)
    from public.card_settlements s
    join pg_temp._cs u on u.approval_date = s.approval_date and u.card_company = s.card_company
   where s.store_code = p_store
     and (s.deposit_date, s.sales_amount, s.fee_amount, s.deposit_amount)
         is distinct from (u.deposit_date, u.sales_amount, u.fee_amount, u.deposit_amount);
  get diagnostics v_upd = row_count;

  insert into public.card_settlements as s (store_code, card_company, approval_date, deposit_date, sales_amount,
                                            fee_amount, deposit_amount, upload_batch_id)
  select p_store, card_company, approval_date, deposit_date, sales_amount, fee_amount, deposit_amount, v_batch
    from pg_temp._cs
  on conflict (store_code, approval_date, card_company) do update
     set deposit_date = excluded.deposit_date, sales_amount = excluded.sales_amount,
         fee_amount = excluded.fee_amount, deposit_amount = excluded.deposit_amount,
         upload_batch_id = excluded.upload_batch_id
   where (s.deposit_date, s.sales_amount, s.fee_amount, s.deposit_amount)
         is distinct from (excluded.deposit_date, excluded.sales_amount, excluded.fee_amount, excluded.deposit_amount);

  select count(*) into v_ins from public.card_settlements where upload_batch_id = v_batch;
  v_ins := v_ins - v_upd;
  update public.upload_batches
     set rows_inserted = v_ins, rows_updated = v_upd, rows_duplicate = v_total - v_ins - v_upd
   where id = v_batch;
  return jsonb_build_object('batch_id', v_batch, 'total', v_total, 'inserted', v_ins, 'updated', v_upd,
                            'duplicate', v_total - v_ins - v_upd, 'from', v_from, 'to', v_to);
end $$;

revoke all on function public.upload_card_approval(text, text, text, text, jsonb) from public, anon;
revoke all on function public.upload_card_settlement(text, text, text, text, jsonb) from public, anon;
grant execute on function public.upload_card_approval(text, text, text, text, jsonb) to authenticated, service_role;
grant execute on function public.upload_card_settlement(text, text, text, text, jsonb) to authenticated, service_role;

-- 4) 되돌리기 (은행 + POS + 카드) ----------------------------------------------
create or replace function public.revert_upload(p_batch_id bigint)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_role text := private.user_role();
  v_email text;
  b public.upload_batches;
  v_manual int := 0; v_del int := 0; v_unpair int := 0; v_restored int := 0;
begin
  if v_role is null or v_role not in ('owner', 'finance') then
    raise exception '되돌리기 권한이 없습니다 (경영관리·경리만 가능)' using errcode = '42501';
  end if;
  select * into b from public.upload_batches where id = p_batch_id for update;
  if not found then raise exception '업로드 이력을 찾을 수 없습니다' using errcode = 'P0001'; end if;
  if b.status <> 'active' then raise exception '이미 되돌린 업로드입니다' using errcode = 'P0001'; end if;
  select email into v_email from auth.users where id = auth.uid();

  if b.kind = 'bank' then
    select count(*) filter (where classified_by = 'manual') into v_manual
      from public.bank_transactions where upload_batch_id = p_batch_id;
    with g as (
      select distinct transfer_group from public.bank_transactions
       where upload_batch_id = p_batch_id and transfer_group is not null
    ), u as (
      update public.bank_transactions t
         set transfer_group = null, category_code = null, classified_by = null, classified_at = null
       where t.transfer_group in (select transfer_group from g)
         and t.upload_batch_id is distinct from p_batch_id
         and t.classified_by = 'auto_transfer'
      returning 1
    ) select count(*) into v_unpair from u;
    delete from public.bank_transactions where upload_batch_id = p_batch_id;
    get diagnostics v_del = row_count;

  else
    -- 같은 지점·종류에서 기간이 겹치는 더 나중 업로드가 살아 있으면 거부 (그 값을 덮어쓰게 되므로)
    if exists (select 1 from public.upload_batches l
                where l.kind = b.kind and l.store_code = b.store_code and l.status = 'active'
                  and l.id > b.id and l.period_from <= b.period_to and l.period_to >= b.period_from) then
      raise exception '이 업로드 이후에 같은 지점·기간으로 올린 파일이 있습니다. 나중 것부터 되돌리세요.'
        using errcode = 'P0001';
    end if;

    if b.kind = 'pos_payment' then
      delete from public.pos_daily_payment p
       where p.upload_batch_id = p_batch_id
         and not exists (select 1 from public.upload_prior_rows r
                          where r.batch_id = p_batch_id and r.tbl = 'pos_daily_payment'
                            and (r.row_data->>'sales_date')::date = p.sales_date);
      get diagnostics v_del = row_count;
      update public.pos_daily_payment p
         set customer_count = (r.row_data->>'customer_count')::int,
             total_sales = (r.row_data->>'total_sales')::bigint,
             card_sales = (r.row_data->>'card_sales')::bigint,
             cash_sales = (r.row_data->>'cash_sales')::bigint,
             local_currency_sales = (r.row_data->>'local_currency_sales')::bigint,
             delivery_sales = (r.row_data->>'delivery_sales')::bigint,
             upload_batch_id = (r.row_data->>'upload_batch_id')::bigint
        from public.upload_prior_rows r
       where r.batch_id = p_batch_id and r.tbl = 'pos_daily_payment'
         and p.store_code = r.row_data->>'store_code' and p.sales_date = (r.row_data->>'sales_date')::date;
      get diagnostics v_restored = row_count;

    elsif b.kind = 'pos_category' then
      delete from public.pos_daily_category c
       where c.upload_batch_id = p_batch_id
         and not exists (select 1 from public.upload_prior_rows r
                          where r.batch_id = p_batch_id and r.tbl = 'pos_daily_category'
                            and (r.row_data->>'sales_date')::date = c.sales_date
                            and r.row_data->>'category_code' = c.category_code);
      get diagnostics v_del = row_count;
      update public.pos_daily_category c
         set gross_sales = (r.row_data->>'gross_sales')::bigint,
             discount_amount = (r.row_data->>'discount_amount')::bigint,
             net_sales = (r.row_data->>'net_sales')::bigint,
             upload_batch_id = (r.row_data->>'upload_batch_id')::bigint
        from public.upload_prior_rows r
       where r.batch_id = p_batch_id and r.tbl = 'pos_daily_category'
         and c.store_code = r.row_data->>'store_code' and c.sales_date = (r.row_data->>'sales_date')::date
         and c.category_code = r.row_data->>'category_code';
      get diagnostics v_restored = row_count;

    elsif b.kind = 'card_approval' then
      delete from public.card_approvals a
       where a.upload_batch_id = p_batch_id
         and not exists (select 1 from public.upload_prior_rows r
                          where r.batch_id = p_batch_id and r.tbl = 'card_approvals'
                            and (r.row_data->>'id')::bigint = a.id);
      get diagnostics v_del = row_count;
      update public.card_approvals a
         set approval_count = (r.row_data->>'approval_count')::int,
             approval_amount = (r.row_data->>'approval_amount')::bigint,
             cancel_amount = (r.row_data->>'cancel_amount')::bigint,
             upload_batch_id = (r.row_data->>'upload_batch_id')::bigint
        from public.upload_prior_rows r
       where r.batch_id = p_batch_id and r.tbl = 'card_approvals' and a.id = (r.row_data->>'id')::bigint;
      get diagnostics v_restored = row_count;

    elsif b.kind = 'card_settlement' then
      delete from public.card_settlements s
       where s.upload_batch_id = p_batch_id
         and not exists (select 1 from public.upload_prior_rows r
                          where r.batch_id = p_batch_id and r.tbl = 'card_settlements'
                            and (r.row_data->>'id')::bigint = s.id);
      get diagnostics v_del = row_count;
      update public.card_settlements s
         set deposit_date = (r.row_data->>'deposit_date')::date,
             sales_amount = (r.row_data->>'sales_amount')::bigint,
             fee_amount = (r.row_data->>'fee_amount')::bigint,
             deposit_amount = (r.row_data->>'deposit_amount')::bigint,
             upload_batch_id = (r.row_data->>'upload_batch_id')::bigint
        from public.upload_prior_rows r
       where r.batch_id = p_batch_id and r.tbl = 'card_settlements' and s.id = (r.row_data->>'id')::bigint;
      get diagnostics v_restored = row_count;
    end if;
  end if;

  update public.upload_batches
     set status = 'reverted', reverted_at = now(), reverted_by_email = v_email
   where id = p_batch_id;

  if b.kind = 'bank' then perform public.run_etl(false); end if;
  return jsonb_build_object('deleted', v_del, 'restored', v_restored, 'manual_lost', v_manual, 'unpaired', v_unpair);
end $$;

revoke all on function public.revert_upload(bigint) from public, anon;
grant execute on function public.revert_upload(bigint) to authenticated, service_role;

notify pgrst, 'reload schema';
