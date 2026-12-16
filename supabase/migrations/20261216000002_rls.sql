-- =====================================================================
-- 역할·지점별 접근 제어 (RLS)
--   owner(대표)       : 전체 열람, 사용자 관리
--   finance(경리)     : 자금·정산·원가 전체 열람 + 분류/규칙 수정
--   consultant(분석가): 전체 열람 + 분류/규칙 수정
--   store_manager(점장): 본인 지점의 POS·카드 정산만 (통장·손익 불가)
--   marketing / md    : 전 지점 POS·행사 (통장·손익 불가)
-- 데이터 적재는 service_role / postgres 로 수행 (RLS 우회).
-- =====================================================================

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create or replace function private.user_role()
returns text
language sql stable security definer set search_path = ''
as $$ select role from public.profiles where id = (select auth.uid()) $$;

create or replace function private.user_store()
returns text
language sql stable security definer set search_path = ''
as $$ select store_code from public.profiles where id = (select auth.uid()) $$;

revoke all on function private.user_role(), private.user_store() from public, anon;
grant execute on function private.user_role(), private.user_store() to authenticated;

-- ---------------------------------------------------------------------
-- 기본 권한: anon 차단, authenticated 는 SELECT 만 (행 범위는 RLS)
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'stores','account_categories','pos_categories','card_companies','holidays',
    'bank_accounts','vendors','card_fee_contracts','fixed_costs','classification_rules',
    'bank_transactions','card_approvals','card_settlements','tax_invoices',
    'pos_daily_payment','pos_daily_category','promotions',
    'profiles','demo_anomalies']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);   -- 데이터 적재(REST)용
  end loop;
end $$;
grant usage, select on all sequences in schema public to service_role;

-- ---------------------------------------------------------------------
-- 공통 코드: 로그인 사용자 모두 열람
-- ---------------------------------------------------------------------
create policy "codes_read" on public.stores             for select to authenticated using (true);
create policy "codes_read" on public.account_categories for select to authenticated using (true);
create policy "codes_read" on public.pos_categories     for select to authenticated using (true);
create policy "codes_read" on public.card_companies     for select to authenticated using (true);
create policy "codes_read" on public.holidays           for select to authenticated using (true);

-- ---------------------------------------------------------------------
-- 자금·원가 데이터: 대표 / 경리 / 분석가 전용
-- ---------------------------------------------------------------------
create policy "finance_read" on public.bank_accounts        for select to authenticated
  using ((select private.user_role()) in ('owner','finance','consultant'));
create policy "finance_read" on public.bank_transactions    for select to authenticated
  using ((select private.user_role()) in ('owner','finance','consultant'));
create policy "finance_read" on public.vendors              for select to authenticated
  using ((select private.user_role()) in ('owner','finance','consultant'));
create policy "finance_read" on public.card_fee_contracts   for select to authenticated
  using ((select private.user_role()) in ('owner','finance','consultant'));
create policy "finance_read" on public.fixed_costs          for select to authenticated
  using ((select private.user_role()) in ('owner','finance','consultant'));
create policy "finance_read" on public.classification_rules for select to authenticated
  using ((select private.user_role()) in ('owner','finance','consultant'));
create policy "finance_read" on public.tax_invoices         for select to authenticated
  using ((select private.user_role()) in ('owner','finance','consultant'));

-- 카드 승인·정산: 자금 담당 전체 + 점장은 본인 지점
create policy "card_read" on public.card_approvals for select to authenticated
  using (
    (select private.user_role()) in ('owner','finance','consultant')
    or ((select private.user_role()) = 'store_manager' and store_code = (select private.user_store()))
  );
create policy "card_read" on public.card_settlements for select to authenticated
  using (
    (select private.user_role()) in ('owner','finance','consultant')
    or ((select private.user_role()) = 'store_manager' and store_code = (select private.user_store()))
  );

-- POS·행사: 점장 제외 전 역할 전체, 점장은 본인 지점
create policy "pos_read" on public.pos_daily_payment for select to authenticated
  using (
    (select private.user_role()) in ('owner','finance','consultant','marketing','md')
    or ((select private.user_role()) = 'store_manager' and store_code = (select private.user_store()))
  );
create policy "pos_read" on public.pos_daily_category for select to authenticated
  using (
    (select private.user_role()) in ('owner','finance','consultant','marketing','md')
    or ((select private.user_role()) = 'store_manager' and store_code = (select private.user_store()))
  );
create policy "promo_read" on public.promotions for select to authenticated
  using (
    (select private.user_role()) in ('owner','finance','consultant','marketing','md')
    or ((select private.user_role()) = 'store_manager' and store_code = (select private.user_store()))
  );

-- ---------------------------------------------------------------------
-- 쓰기 권한
-- ---------------------------------------------------------------------
-- 통장 거래: 분류 관련 컬럼만 수정 가능 (금액·일시 등 원천은 불변)
grant update (category_code, vendor_id, transfer_group, classified_by, classified_at, memo)
  on public.bank_transactions to authenticated;
create policy "finance_classify" on public.bank_transactions for update to authenticated
  using      ((select private.user_role()) in ('owner','finance','consultant'))
  with check ((select private.user_role()) in ('owner','finance','consultant'));

-- 분류 규칙: 경리·분석가 관리
grant insert, update, delete on public.classification_rules to authenticated;
grant usage on sequence public.classification_rules_id_seq to authenticated;
create policy "rules_write" on public.classification_rules for insert to authenticated
  with check ((select private.user_role()) in ('owner','finance','consultant'));
create policy "rules_update" on public.classification_rules for update to authenticated
  using      ((select private.user_role()) in ('owner','finance','consultant'))
  with check ((select private.user_role()) in ('owner','finance','consultant'));
create policy "rules_delete" on public.classification_rules for delete to authenticated
  using ((select private.user_role()) in ('owner','finance','consultant'));

-- 행사: 마케팅·대표 관리
grant insert, update, delete on public.promotions to authenticated;
create policy "promo_insert" on public.promotions for insert to authenticated
  with check ((select private.user_role()) in ('owner','marketing','consultant'));
create policy "promo_update" on public.promotions for update to authenticated
  using      ((select private.user_role()) in ('owner','marketing','consultant'))
  with check ((select private.user_role()) in ('owner','marketing','consultant'));
create policy "promo_delete" on public.promotions for delete to authenticated
  using ((select private.user_role()) in ('owner','marketing','consultant'));

-- ---------------------------------------------------------------------
-- 프로필: 본인 행 열람, 대표는 전체 열람·관리 (본인 역할 변경 불가)
-- ---------------------------------------------------------------------
create policy "profile_read" on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select private.user_role()) = 'owner');
grant insert, update, delete on public.profiles to authenticated;
create policy "profile_insert" on public.profiles for insert to authenticated
  with check ((select private.user_role()) = 'owner');
create policy "profile_update" on public.profiles for update to authenticated
  using      ((select private.user_role()) = 'owner' and id <> (select auth.uid()))
  with check ((select private.user_role()) = 'owner');
create policy "profile_delete" on public.profiles for delete to authenticated
  using ((select private.user_role()) = 'owner' and id <> (select auth.uid()));

-- 데모 정답지: 대표·분석가
create policy "demo_read" on public.demo_anomalies for select to authenticated
  using ((select private.user_role()) in ('owner','consultant'));
