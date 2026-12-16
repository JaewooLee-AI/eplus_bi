-- =====================================================================
-- 012 데이터 업로드 (4) — 홈택스 전자세금계산서 · 전자계산서
--   - 국세청 승인번호(approval_no)가 고유 키: 이미 있는 승인번호는 건너뜀 (세금계산서는 발급 후
--     고치지 않고 '수정세금계산서'를 새 승인번호로 발급하므로 덮어쓰기 없음)
--   - 되돌리기 = 그 업로드로 들어온 행 삭제
-- SQL Editor 에서 한 번 실행 (011 이후).
-- =====================================================================

alter table public.upload_batches drop constraint if exists upload_batches_kind_check;
alter table public.upload_batches
  add constraint upload_batches_kind_check
  check (kind in ('bank', 'pos_payment', 'pos_category', 'card_approval', 'card_settlement', 'tax_invoice'));

alter table public.tax_invoices add column if not exists upload_batch_id bigint references public.upload_batches(id);
create sequence if not exists public.tax_invoices_id_seq owned by public.tax_invoices.id;
select setval('public.tax_invoices_id_seq', coalesce((select max(id) from public.tax_invoices), 0) + 1, false);
alter table public.tax_invoices alter column id set default nextval('public.tax_invoices_id_seq');

-- p_rows: [{approval_no, direction, doc_type, issue_date, vendor_id, counterparty_name, counterparty_biz_no,
--           item_name, supply_amount, tax_amount, total_amount}]
create or replace function public.upload_tax_invoices(
  p_store text, p_file_name text, p_file_sha256 text, p_storage_path text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_email text := private.upload_guard('tax_invoice', p_store, p_file_sha256);
  v_batch bigint; v_total int; v_ins int; v_from date; v_to date;
begin
  create temp table pg_temp._ti on commit drop as
  select r->>'approval_no' as approval_no,
         r->>'direction' as direction,
         r->>'doc_type' as doc_type,
         (r->>'issue_date')::date as issue_date,
         (r->>'vendor_id')::int as vendor_id,
         r->>'counterparty_name' as counterparty_name,
         r->>'counterparty_biz_no' as counterparty_biz_no,
         coalesce(nullif(r->>'item_name', ''), '-') as item_name,
         (r->>'supply_amount')::bigint as supply_amount,
         (r->>'tax_amount')::bigint as tax_amount,
         (r->>'total_amount')::bigint as total_amount
    from jsonb_array_elements(p_rows) r;
  select count(*), min(issue_date), max(issue_date) into v_total, v_from, v_to from pg_temp._ti;
  if v_total = 0 then raise exception '올릴 세금계산서가 없습니다' using errcode = 'P0001'; end if;

  insert into public.upload_batches (kind, store_code, file_name, file_sha256, storage_path, period_from, period_to,
                                     rows_total, uploaded_by_email)
  values ('tax_invoice', p_store, p_file_name, p_file_sha256, p_storage_path, v_from, v_to, v_total, v_email)
  returning id into v_batch;

  insert into public.tax_invoices (approval_no, store_code, direction, doc_type, issue_date, vendor_id,
                                   counterparty_name, counterparty_biz_no, item_name,
                                   supply_amount, tax_amount, total_amount, upload_batch_id)
  select approval_no, p_store, direction, doc_type, issue_date, vendor_id, counterparty_name, counterparty_biz_no,
         item_name, supply_amount, tax_amount, total_amount, v_batch
    from pg_temp._ti
  on conflict (approval_no) do nothing;
  get diagnostics v_ins = row_count;

  -- 매입처 연결이 비어 있던 매입 계산서(이번 것 + 예전 것)를 사업자번호로 다시 연결
  --   → 미등록 거래처를 나중에 매입처로 등록하면 다음 업로드 때 자동으로 원가 화면에 잡힘
  update public.tax_invoices t
     set vendor_id = v.id
    from public.vendors v
   where t.vendor_id is null and t.direction = 'purchase' and t.store_code = p_store
     and regexp_replace(t.counterparty_biz_no, '\D', '', 'g') = regexp_replace(v.biz_no, '\D', '', 'g');

  update public.upload_batches set rows_inserted = v_ins, rows_duplicate = v_total - v_ins where id = v_batch;
  return jsonb_build_object('batch_id', v_batch, 'total', v_total, 'inserted', v_ins, 'updated', 0,
                            'duplicate', v_total - v_ins, 'from', v_from, 'to', v_to);
end $$;

revoke all on function public.upload_tax_invoices(text, text, text, text, jsonb) from public, anon;
grant execute on function public.upload_tax_invoices(text, text, text, text, jsonb) to authenticated, service_role;

-- 되돌리기: 세금계산서는 넣은 행만 지우면 되므로 기존 함수 앞단에서 처리
create or replace function public.revert_tax_upload(p_batch_id bigint)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_email text; v_del int;
begin
  if coalesce(private.user_role(), '') not in ('owner', 'finance') then
    raise exception '되돌리기 권한이 없습니다 (경영관리·경리만 가능)' using errcode = '42501';
  end if;
  if not exists (select 1 from public.upload_batches where id = p_batch_id and kind = 'tax_invoice' and status = 'active' for update) then
    raise exception '되돌릴 수 있는 세금계산서 업로드가 아닙니다' using errcode = 'P0001';
  end if;
  select email into v_email from auth.users where id = auth.uid();
  delete from public.tax_invoices where upload_batch_id = p_batch_id;
  get diagnostics v_del = row_count;
  update public.upload_batches set status = 'reverted', reverted_at = now(), reverted_by_email = v_email where id = p_batch_id;
  return jsonb_build_object('deleted', v_del, 'restored', 0, 'manual_lost', 0, 'unpaired', 0);
end $$;
revoke all on function public.revert_tax_upload(bigint) from public, anon;
grant execute on function public.revert_tax_upload(bigint) to authenticated, service_role;

notify pgrst, 'reload schema';
