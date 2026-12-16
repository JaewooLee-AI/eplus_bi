-- =====================================================================
-- 010 데이터 업로드 (2) — POS 일별 매출 (결제수단별 · 대분류별)
--   - POS 는 같은 날짜가 나중에 바뀔 수 있음(반품·마감 정정) → 같은 지점·날짜(·분류)는
--     값이 같으면 '중복', 다르면 '변경'으로 덮어쓰고, 덮어쓰기 전 값을 upload_prior_rows 에 보관
--   - revert_upload: 은행/POS 모두 처리. POS 는 새로 넣은 행 삭제 + 바꾼 행은 이전 값으로 복원
--     (같은 지점·종류의 더 나중 업로드가 살아 있으면 먼저 그것부터 되돌려야 함)
-- SQL Editor 에서 한 번 실행 (009 이후).
-- =====================================================================

-- 1) 업로드 이력 확장 ---------------------------------------------------------
alter table public.upload_batches drop constraint if exists upload_batches_kind_check;
alter table public.upload_batches
  add constraint upload_batches_kind_check check (kind in ('bank', 'pos_payment', 'pos_category'));
alter table public.upload_batches add column if not exists store_code text references public.stores(code);
alter table public.upload_batches add column if not exists rows_updated int not null default 0;

alter table public.pos_daily_payment  add column if not exists upload_batch_id bigint references public.upload_batches(id);
alter table public.pos_daily_category add column if not exists upload_batch_id bigint references public.upload_batches(id);

create table if not exists public.upload_prior_rows (
  batch_id  bigint not null references public.upload_batches(id),
  tbl       text   not null,
  row_data  jsonb  not null          -- 덮어쓰기 직전의 행 전체
);
create index if not exists upload_prior_rows_batch on public.upload_prior_rows (batch_id);
alter table public.upload_prior_rows enable row level security;   -- 정책 없음 = API 비공개 (함수만 사용)
revoke all on public.upload_prior_rows from anon, authenticated;
grant all on public.upload_prior_rows to service_role;

-- 공통: 권한 확인 + 같은 파일 재업로드 차단
create or replace function private.upload_guard(p_kind text, p_store text, p_sha text)
returns text language plpgsql security definer set search_path = ''
as $$
declare v_email text;
begin
  if coalesce(private.user_role(), '') not in ('owner', 'finance') then
    raise exception '업로드 권한이 없습니다 (경영관리·경리만 가능)' using errcode = '42501';
  end if;
  if not exists (select 1 from public.stores where code = p_store) then
    raise exception '지점을 찾을 수 없습니다' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.upload_batches
              where kind = p_kind and store_code = p_store and file_sha256 = p_sha and status = 'active') then
    raise exception '같은 파일이 이미 이 지점에 업로드되어 있습니다' using errcode = 'P0001';
  end if;
  select email into v_email from auth.users where id = auth.uid();
  return v_email;
end $$;

-- 2) 결제수단별 일매출 --------------------------------------------------------
-- p_rows: [{sales_date, customer_count, total_sales, card_sales, cash_sales, local_currency_sales, delivery_sales}]
create or replace function public.upload_pos_payment(
  p_store text, p_file_name text, p_file_sha256 text, p_storage_path text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_email text := private.upload_guard('pos_payment', p_store, p_file_sha256);
  v_batch bigint; v_total int; v_ins int; v_upd int; v_from date; v_to date;
begin
  create temp table pg_temp._pp on commit drop as
  select (r->>'sales_date')::date as sales_date,
         (r->>'customer_count')::int as customer_count,
         (r->>'total_sales')::bigint as total_sales,
         (r->>'card_sales')::bigint as card_sales,
         (r->>'cash_sales')::bigint as cash_sales,
         (r->>'local_currency_sales')::bigint as local_currency_sales,
         (r->>'delivery_sales')::bigint as delivery_sales
    from jsonb_array_elements(p_rows) r;
  select count(*), min(sales_date), max(sales_date) into v_total, v_from, v_to from pg_temp._pp;
  if v_total = 0 then raise exception '올릴 매출이 없습니다' using errcode = 'P0001'; end if;

  insert into public.upload_batches (kind, store_code, file_name, file_sha256, storage_path, period_from, period_to,
                                     rows_total, uploaded_by_email)
  values ('pos_payment', p_store, p_file_name, p_file_sha256, p_storage_path, v_from, v_to, v_total, v_email)
  returning id into v_batch;

  -- 값이 바뀌는 기존 행: 이전 값 보관
  insert into public.upload_prior_rows (batch_id, tbl, row_data)
  select v_batch, 'pos_daily_payment', to_jsonb(p)
    from public.pos_daily_payment p join pg_temp._pp u on u.sales_date = p.sales_date
   where p.store_code = p_store
     and (p.customer_count, p.total_sales, p.card_sales, p.cash_sales, p.local_currency_sales, p.delivery_sales)
         is distinct from (u.customer_count, u.total_sales, u.card_sales, u.cash_sales, u.local_currency_sales, u.delivery_sales);
  get diagnostics v_upd = row_count;

  insert into public.pos_daily_payment as p (store_code, sales_date, customer_count, total_sales, card_sales,
                                             cash_sales, local_currency_sales, delivery_sales, upload_batch_id)
  select p_store, sales_date, customer_count, total_sales, card_sales, cash_sales, local_currency_sales, delivery_sales, v_batch
    from pg_temp._pp
  on conflict (store_code, sales_date) do update
     set customer_count = excluded.customer_count, total_sales = excluded.total_sales,
         card_sales = excluded.card_sales, cash_sales = excluded.cash_sales,
         local_currency_sales = excluded.local_currency_sales, delivery_sales = excluded.delivery_sales,
         upload_batch_id = excluded.upload_batch_id
   where (p.customer_count, p.total_sales, p.card_sales, p.cash_sales, p.local_currency_sales, p.delivery_sales)
         is distinct from (excluded.customer_count, excluded.total_sales, excluded.card_sales, excluded.cash_sales,
                           excluded.local_currency_sales, excluded.delivery_sales);

  select count(*) into v_ins from public.pos_daily_payment where upload_batch_id = v_batch;
  v_ins := v_ins - v_upd;
  update public.upload_batches
     set rows_inserted = v_ins, rows_updated = v_upd, rows_duplicate = v_total - v_ins - v_upd
   where id = v_batch;
  return jsonb_build_object('batch_id', v_batch, 'total', v_total, 'inserted', v_ins, 'updated', v_upd,
                            'duplicate', v_total - v_ins - v_upd, 'from', v_from, 'to', v_to);
end $$;

-- 3) 대분류별 일매출 ----------------------------------------------------------
-- p_rows: [{sales_date, category_code, gross_sales, discount_amount, net_sales}]
create or replace function public.upload_pos_category(
  p_store text, p_file_name text, p_file_sha256 text, p_storage_path text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_email text := private.upload_guard('pos_category', p_store, p_file_sha256);
  v_batch bigint; v_total int; v_ins int; v_upd int; v_from date; v_to date;
begin
  create temp table pg_temp._pc on commit drop as
  select (r->>'sales_date')::date as sales_date,
         r->>'category_code' as category_code,
         (r->>'gross_sales')::bigint as gross_sales,
         (r->>'discount_amount')::bigint as discount_amount,
         (r->>'net_sales')::bigint as net_sales
    from jsonb_array_elements(p_rows) r;
  select count(*), min(sales_date), max(sales_date) into v_total, v_from, v_to from pg_temp._pc;
  if v_total = 0 then raise exception '올릴 매출이 없습니다' using errcode = 'P0001'; end if;

  insert into public.upload_batches (kind, store_code, file_name, file_sha256, storage_path, period_from, period_to,
                                     rows_total, uploaded_by_email)
  values ('pos_category', p_store, p_file_name, p_file_sha256, p_storage_path, v_from, v_to, v_total, v_email)
  returning id into v_batch;

  insert into public.upload_prior_rows (batch_id, tbl, row_data)
  select v_batch, 'pos_daily_category', to_jsonb(c)
    from public.pos_daily_category c
    join pg_temp._pc u on u.sales_date = c.sales_date and u.category_code = c.category_code
   where c.store_code = p_store
     and (c.gross_sales, c.discount_amount, c.net_sales) is distinct from (u.gross_sales, u.discount_amount, u.net_sales);
  get diagnostics v_upd = row_count;

  insert into public.pos_daily_category as c (store_code, sales_date, category_code, gross_sales, discount_amount,
                                              net_sales, upload_batch_id)
  select p_store, sales_date, category_code, gross_sales, discount_amount, net_sales, v_batch from pg_temp._pc
  on conflict (store_code, sales_date, category_code) do update
     set gross_sales = excluded.gross_sales, discount_amount = excluded.discount_amount,
         net_sales = excluded.net_sales, upload_batch_id = excluded.upload_batch_id
   where (c.gross_sales, c.discount_amount, c.net_sales)
         is distinct from (excluded.gross_sales, excluded.discount_amount, excluded.net_sales);

  select count(*) into v_ins from public.pos_daily_category where upload_batch_id = v_batch;
  v_ins := v_ins - v_upd;
  update public.upload_batches
     set rows_inserted = v_ins, rows_updated = v_upd, rows_duplicate = v_total - v_ins - v_upd
   where id = v_batch;
  return jsonb_build_object('batch_id', v_batch, 'total', v_total, 'inserted', v_ins, 'updated', v_upd,
                            'duplicate', v_total - v_ins - v_upd, 'from', v_from, 'to', v_to);
end $$;

revoke all on function public.upload_pos_payment(text, text, text, text, jsonb) from public, anon;
revoke all on function public.upload_pos_category(text, text, text, text, jsonb) from public, anon;
grant execute on function public.upload_pos_payment(text, text, text, text, jsonb) to authenticated, service_role;
grant execute on function public.upload_pos_category(text, text, text, text, jsonb) to authenticated, service_role;
revoke all on function private.upload_guard(text, text, text) from public, anon, authenticated;

-- 4) 되돌리기 (은행 + POS) -----------------------------------------------------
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
      -- 새로 넣은 행 삭제 (이전 값이 없는 행)
      delete from public.pos_daily_payment p
       where p.upload_batch_id = p_batch_id
         and not exists (select 1 from public.upload_prior_rows r
                          where r.batch_id = p_batch_id and r.tbl = 'pos_daily_payment'
                            and (r.row_data->>'sales_date')::date = p.sales_date);
      get diagnostics v_del = row_count;
      -- 바꾼 행 복원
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
