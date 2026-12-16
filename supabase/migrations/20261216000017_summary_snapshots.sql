-- =====================================================================
-- 017 · 집계 미리 계산 (화면 속도)
--   문제: 대시보드·경리·대사 화면을 열 때마다 무거운 집계 뷰 약 20개를 원본 거래(약 8만 행)에서
--         동시에 다시 계산한다. 작은 DB 서버에서는 동시 계산이 서로 CPU 를 다퉈 1~3초씩 걸린다.
--   해결: 무거운 집계 결과를 private 스키마의 materialized view(저장된 결과표)로 만들어 두고,
--         public 보호 뷰가 그 저장된 결과를 읽게 한다. 열 이름·순서·권한 확인은 그대로라 화면 코드는 바뀌지 않는다.
--   갱신: 원본 데이터 테이블이 바뀌면 '갱신 필요' 표시만 남기고(가벼움),
--         Supabase Cron 이 10초마다 확인해 표시가 있으면 저장된 결과를 다시 계산한다.
--         → 업로드·재분류·매입처·고정비 저장 후 대시보드 숫자는 보통 10~20초 안에 반영된다.
--   즉시 반영이 필요한 화면용 뷰(미분류 묶음, 거래 목록, 고정비 점검, 매입처 목록 등)는 바꾸지 않는다.
--   * private 원본 뷰 정의를 나중에 바꾸면, 이 파일 하단의 refresh 함수로 다시 계산해야 반영된다.
--   * 여러 번 실행해도 안전
-- =====================================================================

create extension if not exists pg_cron;

-- 1) 갱신 상태 (한 행) ------------------------------------------------------------------
create table if not exists private.summary_state (
  id            int primary key default 1 check (id = 1),
  dirty         boolean not null default true,
  dirtied_at    timestamptz,
  refreshed_at  timestamptz,
  last_ms       int
);
insert into private.summary_state (id) values (1) on conflict do nothing;
revoke all on private.summary_state from public, anon, authenticated;
grant select on private.summary_state to service_role;

-- 2) 저장된 결과표 + 보호 뷰 교체 ------------------------------------------------------
do $$
declare
  v text;
  mv text;
  views text[] := array[
    -- 경영 대시보드
    'v_kpi_summary', 'v_alerts', 'v_daily_balance', 'v_cash_forecast_weekly',
    'v_monthly_pnl_store', 'v_monthly_cashflow', 'v_monthly_vendor_cost',
    -- 경리 화면
    'v_card_fee_monthly', 'v_payment_schedule', 'v_receipt_reconciliation', 'v_transfer_flow'
  ];
begin
  foreach v in array views loop
    mv := 'mv_' || substr(v, 3);
    if not exists (select 1 from pg_matviews where schemaname = 'private' and matviewname = mv) then
      execute format('create materialized view private.%I as select * from private.%I with data', mv, v);
    end if;
    execute format('revoke all on private.%I from public, anon', mv);
    execute format('grant select on private.%I to authenticated, service_role', mv);

    -- 보호 뷰: 원본 뷰 대신 저장된 결과를 읽음 (권한 조건은 005 와 동일)
    execute format($f$
      create or replace view public.%1$I with (security_invoker = true) as
      select * from private.%2$I
      where current_user in ('postgres', 'service_role')
         or (select private.user_role()) in ('owner', 'finance', 'consultant')
    $f$, v, mv);
  end loop;
end $$;

-- 대사 업무: 예외 목록은 저장된 결과, 처리 상태(recon_items)는 실시간으로 붙인다
create materialized view if not exists private.mv_recon_exceptions as
  select * from private.v_recon_exceptions with data;
revoke all on private.mv_recon_exceptions from public, anon;
grant select on private.mv_recon_exceptions to authenticated, service_role;

create or replace view public.v_recon_items with (security_invoker = true) as
select e.*, coalesce(r.status, 'open') as status, r.memo, r.updated_by_email, r.updated_at
  from private.mv_recon_exceptions e
  left join public.recon_items r on r.item_key = e.item_key
 where current_user in ('postgres', 'service_role')
    or (select private.user_role()) in ('owner', 'finance', 'consultant');

-- 화면에서 정렬·범위 조회하는 순서대로 색인
create index if not exists mv_daily_balance_ord       on private.mv_daily_balance (balance_date, account_id);
create index if not exists mv_monthly_cashflow_ord    on private.mv_monthly_cashflow (month, store_code, category_code);
create index if not exists mv_monthly_vendor_cost_ord on private.mv_monthly_vendor_cost (month, store_code, vendor_id);
create index if not exists mv_alerts_ord              on private.mv_alerts (event_date);
create index if not exists mv_recon_exceptions_key    on private.mv_recon_exceptions (item_key);

-- 3) 다시 계산 -------------------------------------------------------------------------
create or replace function private.refresh_summaries(p_force boolean default false)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  t0 timestamptz := clock_timestamp();
  ms int;
begin
  -- 갱신 필요 표시를 먼저 지운다 (계산 중에 들어온 변경은 다시 표시되어 다음 차례에 반영)
  update private.summary_state set dirty = false where id = 1 and (dirty or p_force);
  if not found then
    return 0;
  end if;

  refresh materialized view private.mv_kpi_summary;
  refresh materialized view private.mv_alerts;
  refresh materialized view private.mv_daily_balance;
  refresh materialized view private.mv_cash_forecast_weekly;
  refresh materialized view private.mv_monthly_pnl_store;
  refresh materialized view private.mv_monthly_cashflow;
  refresh materialized view private.mv_monthly_vendor_cost;
  refresh materialized view private.mv_card_fee_monthly;
  refresh materialized view private.mv_payment_schedule;
  refresh materialized view private.mv_receipt_reconciliation;
  refresh materialized view private.mv_transfer_flow;
  refresh materialized view private.mv_recon_exceptions;

  ms := (extract(epoch from clock_timestamp() - t0) * 1000)::int;
  update private.summary_state set refreshed_at = now(), last_ms = ms where id = 1;
  return ms;
end $$;
revoke all on function private.refresh_summaries(boolean) from public, anon, authenticated;

-- 4) 원본 데이터가 바뀌면 '갱신 필요' 표시 --------------------------------------------
create or replace function private.mark_summaries_dirty()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- 이미 표시돼 있으면 아무 것도 잠그지 않음
  update private.summary_state set dirty = true, dirtied_at = now() where id = 1 and not dirty;
  return null;
end $$;
revoke all on function private.mark_summaries_dirty() from public, anon, authenticated;

do $$
declare
  t text;
  tables text[] := array[
    'stores', 'account_categories', 'pos_categories', 'card_companies', 'holidays',
    'bank_accounts', 'vendors', 'card_fee_contracts', 'fixed_costs', 'classification_rules',
    'bank_transactions', 'card_approvals', 'card_settlements', 'tax_invoices',
    'pos_daily_payment', 'pos_daily_category', 'promotions', 'demo_anomalies'
  ];
begin
  foreach t in array tables loop
    execute format('drop trigger if exists summaries_dirty on public.%I', t);
    execute format(
      'create trigger summaries_dirty after insert or update or delete on public.%I
         for each statement execute function private.mark_summaries_dirty()', t);
    execute format('drop trigger if exists summaries_dirty_truncate on public.%I', t);
    execute format(
      'create trigger summaries_dirty_truncate after truncate on public.%I
         for each statement execute function private.mark_summaries_dirty()', t);
  end loop;
end $$;

-- 5) 10초마다 확인해 다시 계산 + 실행 기록 정리 ---------------------------------------------
select cron.unschedule(jobid) from cron.job where jobname in ('eplus-refresh-summaries', 'eplus-cron-log-cleanup');
select cron.schedule('eplus-refresh-summaries', '10 seconds', $$select private.refresh_summaries()$$);
select cron.schedule('eplus-cron-log-cleanup', '17 3 * * *',
  $$delete from cron.job_run_details where end_time < now() - interval '2 days'$$);

-- 데이터 기준 시각·마지막 계산 시각 (경영관리·경리·분석가 확인용)
create or replace function public.summary_status()
returns table (dirty boolean, dirtied_at timestamptz, refreshed_at timestamptz, last_ms int)
language sql
stable
security definer
set search_path = ''
as $$
  select s.dirty, s.dirtied_at, s.refreshed_at, s.last_ms
    from private.summary_state s
   -- security definer 안에서는 current_user 가 소유자라서, 호출자는 JWT 로 확인한다
   where (select auth.role()) = 'service_role'
      or (select private.user_role()) in ('owner', 'finance', 'consultant');
$$;
revoke all on function public.summary_status() from public, anon;
grant execute on function public.summary_status() to authenticated, service_role;

-- 첫 계산 시각 기록 (위에서 with data 로 이미 계산됨)
update private.summary_state set dirty = false, refreshed_at = now() where id = 1;

notify pgrst, 'reload schema';
