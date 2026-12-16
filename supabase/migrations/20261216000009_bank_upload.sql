-- =====================================================================
-- 009 데이터 업로드 (1) — 은행 거래내역
--   - upload_batches        : 업로드 1건 = 파일 1개 (원본은 Storage 비공개 버킷 'uploads')
--   - bank_transactions     : upload_batch_id 추가, id 는 시퀀스로 발급
--   - upload_bank_transactions(...) : 중복 건너뛰고 적재 → ETL(내부이체·규칙 분류) 자동 실행
--   - revert_upload(...)    : 업로드 1건 되돌리기 (그 파일로 들어온 거래만 삭제)
--   권한: 경영관리(owner)·경리(finance)만 업로드·되돌리기. 이력 조회는 경영·경리·분석가.
-- SQL Editor 에서 한 번 실행.
-- =====================================================================

-- 1) 업로드 이력 -------------------------------------------------------------
create table if not exists public.upload_batches (
  id                bigint generated always as identity primary key,
  kind              text not null check (kind in ('bank')),          -- 이후 pos, card, invoice 추가
  account_id        int references public.bank_accounts(id),
  file_name         text not null,
  file_sha256       text not null,
  storage_path      text,
  period_from       date,
  period_to         date,
  rows_total        int not null default 0,
  rows_inserted     int not null default 0,
  rows_duplicate    int not null default 0,
  status            text not null default 'active' check (status in ('active','reverted')),
  uploaded_by       uuid default auth.uid(),
  uploaded_by_email text,
  uploaded_at       timestamptz not null default now(),
  reverted_by_email text,
  reverted_at       timestamptz,
  note              text
);
comment on table public.upload_batches is '원천 데이터 업로드 이력 (파일 단위, 되돌리기 가능)';
create index if not exists upload_batches_at on public.upload_batches (uploaded_at desc);

alter table public.bank_transactions
  add column if not exists upload_batch_id bigint references public.upload_batches(id);
create index if not exists bank_transactions_batch on public.bank_transactions (upload_batch_id)
  where upload_batch_id is not null;

-- 거래 id 발급용 시퀀스 (기존 최대값 다음부터)
create sequence if not exists public.bank_transactions_id_seq;
select setval('public.bank_transactions_id_seq',
              greatest((select coalesce(max(id), 0) from public.bank_transactions), 1));

-- 2) 업로드 적재 함수 --------------------------------------------------------
-- p_rows: [{tx_datetime:'2026-12-16 09:10:00', description, counterparty, deposit, withdrawal, balance, memo}, ...]
create or replace function public.upload_bank_transactions(
  p_account_id int, p_file_name text, p_file_sha256 text, p_storage_path text, p_rows jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_role text := private.user_role();
  v_email text;
  v_batch bigint;
  v_total int; v_ins int; v_dup int;
  v_from date; v_to date;
  v_etl jsonb;
begin
  if v_role is null or v_role not in ('owner', 'finance') then
    raise exception '업로드 권한이 없습니다 (경영관리·경리만 가능)' using errcode = '42501';
  end if;
  if not exists (select 1 from public.bank_accounts where id = p_account_id) then
    raise exception '계좌를 찾을 수 없습니다' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception '올릴 거래가 없습니다' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.upload_batches
              where kind = 'bank' and account_id = p_account_id
                and file_sha256 = p_file_sha256 and status = 'active') then
    raise exception '같은 파일이 이미 이 계좌에 업로드되어 있습니다' using errcode = 'P0001';
  end if;

  select email into v_email from auth.users where id = auth.uid();

  create temp table pg_temp._up on commit drop as
  select (r->>'tx_datetime')::timestamp        as tx_datetime,
         coalesce(nullif(btrim(r->>'description'), ''), '-') as description,
         coalesce(nullif(btrim(r->>'counterparty'), ''), '-') as counterparty,
         coalesce((r->>'deposit')::bigint, 0)    as deposit,
         coalesce((r->>'withdrawal')::bigint, 0) as withdrawal,
         (r->>'balance')::bigint                 as balance,
         nullif(btrim(r->>'memo'), '')           as memo,
         ord
    from jsonb_array_elements(p_rows) with ordinality as e(r, ord);

  select count(*), min(tx_datetime)::date, max(tx_datetime)::date into v_total, v_from, v_to from pg_temp._up;

  -- 이미 있는 거래(같은 계좌·시각·입출금·잔액)는 건너뜀 → 기간이 겹치는 파일도 안전
  create temp table pg_temp._new on commit drop as
  select u.* from pg_temp._up u
   where not exists (
     select 1 from public.bank_transactions t
      where t.account_id = p_account_id and t.tx_datetime = u.tx_datetime
        and t.deposit = u.deposit and t.withdrawal = u.withdrawal and t.balance = u.balance);
  select count(*) into v_ins from pg_temp._new;
  v_dup := v_total - v_ins;

  insert into public.upload_batches (kind, account_id, file_name, file_sha256, storage_path,
                                     period_from, period_to, rows_total, rows_inserted, rows_duplicate,
                                     uploaded_by_email)
  values ('bank', p_account_id, p_file_name, p_file_sha256, p_storage_path,
          v_from, v_to, v_total, v_ins, v_dup, v_email)
  returning id into v_batch;

  insert into public.bank_transactions
    (id, account_id, tx_datetime, description, counterparty, deposit, withdrawal, balance, memo, upload_batch_id)
  select nextval('public.bank_transactions_id_seq'), p_account_id, tx_datetime, description, counterparty,
         deposit, withdrawal, balance, memo, v_batch
    from pg_temp._new order by tx_datetime, ord;

  v_etl := case when v_ins > 0 then public.run_etl(false) else null end;

  return jsonb_build_object('batch_id', v_batch, 'total', v_total, 'inserted', v_ins,
                            'duplicate', v_dup, 'from', v_from, 'to', v_to, 'etl', v_etl);
end $$;

revoke all on function public.upload_bank_transactions(int, text, text, text, jsonb) from public, anon;
grant execute on function public.upload_bank_transactions(int, text, text, text, jsonb) to authenticated, service_role;

-- 3) 되돌리기 ---------------------------------------------------------------
create or replace function public.revert_upload(p_batch_id bigint)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_role text := private.user_role();
  v_email text;
  b public.upload_batches;
  v_manual int; v_del int; v_unpair int;
begin
  if v_role is null or v_role not in ('owner', 'finance') then
    raise exception '되돌리기 권한이 없습니다 (경영관리·경리만 가능)' using errcode = '42501';
  end if;
  select * into b from public.upload_batches where id = p_batch_id for update;
  if not found then raise exception '업로드 이력을 찾을 수 없습니다' using errcode = 'P0001'; end if;
  if b.status <> 'active' then raise exception '이미 되돌린 업로드입니다' using errcode = 'P0001'; end if;

  select email into v_email from auth.users where id = auth.uid();
  select count(*) filter (where classified_by = 'manual') into v_manual
    from public.bank_transactions where upload_batch_id = p_batch_id;

  -- 이 파일의 거래와 짝지어진 내부이체(다른 계좌 쪽)는 짝을 풀어 다시 매칭 대상으로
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

  update public.upload_batches
     set status = 'reverted', reverted_at = now(), reverted_by_email = v_email
   where id = p_batch_id;

  perform public.run_etl(false);
  return jsonb_build_object('deleted', v_del, 'manual_lost', v_manual, 'unpaired', v_unpair);
end $$;

revoke all on function public.revert_upload(bigint) from public, anon;
grant execute on function public.revert_upload(bigint) to authenticated, service_role;

-- 4) RLS ---------------------------------------------------------------------
alter table public.upload_batches enable row level security;
drop policy if exists "finance_read" on public.upload_batches;
create policy "finance_read" on public.upload_batches for select to authenticated
  using ((select private.user_role()) in ('owner', 'finance', 'consultant'));
revoke all on public.upload_batches from anon;
grant select on public.upload_batches to authenticated;
grant all on public.upload_batches to service_role;
grant usage on sequence public.bank_transactions_id_seq to service_role;

-- 5) 원본 파일 보관 — Storage 비공개 버킷 ----------------------------------------
insert into storage.buckets (id, name, public, file_size_limit)
values ('uploads', 'uploads', false, 10485760)          -- 10MB
on conflict (id) do nothing;

drop policy if exists "uploads_insert" on storage.objects;
create policy "uploads_insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'uploads' and (select private.user_role()) in ('owner', 'finance'));
drop policy if exists "uploads_read" on storage.objects;
create policy "uploads_read" on storage.objects for select to authenticated
  using (bucket_id = 'uploads' and (select private.user_role()) in ('owner', 'finance'));

notify pgrst, 'reload schema';
