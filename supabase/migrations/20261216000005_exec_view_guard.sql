-- =====================================================================
-- 경영·경리 전용 뷰 보호
--   문제: 뷰는 RLS 가 없어서, 점장·마케팅이 조회하면 통장 행은 0건인 채로
--         POS 등 볼 수 있는 데이터만으로 계산된 "틀린 결과"가 나왔다
--         (예: 영업이익 = 매출, 가짜 시재입금 부족 경보).
--   해결: 원본 뷰를 private 스키마(API 비공개)로 옮기고, public 에는 같은 이름의
--         얇은 뷰를 둔다. 대표·경리·분석가(+ service_role·postgres)에게만 행을 돌려준다.
--   * 원본 뷰 정의는 바꾸지 않음 (뷰 간 참조는 OID 기준이라 이동해도 그대로 동작)
--   * 공용 뷰(v_business_calendar, v_daily_sales, v_monthly_category_sales,
--     v_card_reconciliation)는 점장 화면에서 쓰므로 그대로 둔다
--   * 여러 번 실행해도 안전 (이미 옮긴 뷰는 건너뜀)
-- =====================================================================

grant usage on schema private to service_role;
-- 보호 뷰의 역할 확인 함수를 service_role 도 호출할 수 있어야 함 (조건식이 함께 평가됨)
grant execute on function private.user_role(), private.user_store() to service_role;

do $$
declare
  v text;
  views text[] := array[
    'v_bank_tx', 'v_unclassified_queue', 'v_daily_balance', 'v_monthly_cashflow',
    'v_monthly_pnl_store', 'v_monthly_vendor_cost', 'v_card_deposit_match',
    'v_receipt_reconciliation', 'v_fixed_cost_check', 'v_duplicate_payments',
    'v_cash_forecast_weekly', 'v_alerts', 'v_kpi_summary',
    'v_unclassified_groups', 'v_card_fee_monthly', 'v_payment_schedule', 'v_transfer_flow'
  ];
begin
  foreach v in array views loop
    -- 1) 원본을 private 로 이동 (이미 옮겼으면 건너뜀)
    if not exists (select 1 from pg_views where schemaname = 'private' and viewname = v) then
      execute format('alter view public.%I set schema private', v);
    end if;

    -- 2) public 에 같은 이름의 보호 뷰
    execute format($f$
      create or replace view public.%1$I with (security_invoker = true) as
      select * from private.%1$I
      where current_user in ('postgres', 'service_role')
         or (select private.user_role()) in ('owner', 'finance', 'consultant')
    $f$, v);

    execute format('revoke all on public.%I from public, anon', v);
    execute format('grant select on public.%I to authenticated, service_role', v);

    -- 3) private 원본: API 로는 노출되지 않음. 보호 뷰(security_invoker)를 통해서만 읽힘
    execute format('revoke all on private.%I from public, anon', v);
    execute format('grant select on private.%I to authenticated, service_role', v);
  end loop;
end $$;

-- PostgREST 스키마 캐시 갱신
notify pgrst, 'reload schema';
