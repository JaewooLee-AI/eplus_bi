-- =====================================================================
-- 019 · 날씨 예보 + 대분류 수요예측 결과  — 2단계 S2
--
--  - weather_forecast : 기상청 단기(~3일)·중기(4~10일) 예보, 남양주(평내 격자 64,128 / 중기 서울·경기)
--                       날짜별 최신 발표만 보관 (scripts/fetch_forecast.py)
--  - forecast_runs    : 예측 실행 이력 (scripts/run_forecast.py)
--  - demand_forecast  : 지점 × 대분류 × 날짜 예측 매출 (중앙값 + 80% 범위 + 비교 기준)
--  - forecast_accuracy: 실행 시점 백테스트 정확도 (모델 vs 기준 방식)
--
--  권한: 쓰기는 service_role(배치)만. 읽기는 POS 와 같은 범위
--        (경영관리·경리·컨설턴트·마케팅·MD 전체, 점장은 본인 지점). 날씨 예보는 등록 사용자 전체.
-- =====================================================================

create table if not exists public.weather_forecast (
  fcst_date   date primary key,
  source      text        not null check (source in ('short', 'mid')),
  issued_at   timestamptz not null,               -- 기상청 발표 시각
  temp_min    numeric(4,1),
  temp_max    numeric(4,1),
  rain_prob   smallint,                           -- 강수확률 % (하루 중 최대)
  precip_mm   numeric(6,1),                       -- 예상 강수량 합 (단기예보만)
  snow_cm     numeric(5,1),                       -- 예상 적설 합 (단기예보만)
  sky         text,                               -- 맑음/구름많음/흐림/비/눈 등
  fetched_at  timestamptz not null default now()
);
comment on table public.weather_forecast is '기상청 단기·중기 예보 (날짜별 최신 발표)';

create table if not exists public.forecast_runs (
  id            bigint generated always as identity primary key,
  created_at    timestamptz not null default now(),
  data_until    date not null,                    -- 학습에 쓴 마지막 매출일
  horizon_from  date not null,
  horizon_to    date not null,
  model         text not null,
  note          text
);
comment on table public.forecast_runs is '수요예측 실행 이력';

create table if not exists public.demand_forecast (
  run_id         bigint not null references public.forecast_runs(id) on delete cascade,
  store_code     text   not null references public.stores(code),
  category_code  text   not null references public.pos_categories(code),
  target_date    date   not null,
  pred           bigint not null,                 -- 예측 순매출 (중앙값)
  lo             bigint not null,                 -- 80% 범위 하단
  hi             bigint not null,                 -- 80% 범위 상단
  baseline       bigint,                          -- 기준 방식: 최근 4주 같은 요일 평균
  weather_src    text   not null check (weather_src in ('actual', 'short', 'mid', 'normal')),
  primary key (run_id, store_code, category_code, target_date)
);
comment on table public.demand_forecast is '지점·대분류별 일 매출 예측';

create table if not exists public.forecast_accuracy (
  run_id         bigint not null references public.forecast_runs(id) on delete cascade,
  store_code     text   not null references public.stores(code),
  category_code  text   not null,                 -- 'TOTAL' = 지점 합계
  test_from      date   not null,
  test_to        date   not null,
  n_days         int    not null,
  mape_model     numeric(6,4) not null,
  mape_base      numeric(6,4) not null,
  primary key (run_id, store_code, category_code)
);
comment on table public.forecast_accuracy is '수요예측 백테스트 정확도 (MAPE, 모델 vs 기준 방식)';

-- ---------------------------------------------------------------------
alter table public.weather_forecast  enable row level security;
alter table public.forecast_runs     enable row level security;
alter table public.demand_forecast   enable row level security;
alter table public.forecast_accuracy enable row level security;

drop policy if exists "wf_read" on public.weather_forecast;
create policy "wf_read" on public.weather_forecast for select to authenticated
  using ((select private.user_role()) is not null);

drop policy if exists "fr_read" on public.forecast_runs;
create policy "fr_read" on public.forecast_runs for select to authenticated
  using ((select private.user_role()) is not null);

drop policy if exists "df_read" on public.demand_forecast;
create policy "df_read" on public.demand_forecast for select to authenticated
  using (
    (select private.user_role()) in ('owner','finance','consultant','marketing','md')
    or ((select private.user_role()) = 'store_manager' and store_code = (select private.user_store()))
  );

drop policy if exists "fa_read" on public.forecast_accuracy;
create policy "fa_read" on public.forecast_accuracy for select to authenticated
  using (
    (select private.user_role()) in ('owner','finance','consultant','marketing','md')
    or ((select private.user_role()) = 'store_manager' and store_code = (select private.user_store()))
  );

revoke all on public.weather_forecast, public.forecast_runs, public.demand_forecast, public.forecast_accuracy from anon;
grant select on public.weather_forecast, public.forecast_runs, public.demand_forecast, public.forecast_accuracy to authenticated;
grant all on public.weather_forecast, public.forecast_runs, public.demand_forecast, public.forecast_accuracy to service_role;

create index if not exists demand_forecast_store_date on public.demand_forecast (store_code, target_date);
