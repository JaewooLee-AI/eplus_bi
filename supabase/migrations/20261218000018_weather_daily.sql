-- =====================================================================
-- 018 · 실제 날씨(기상청 ASOS 일자료) 테이블  — 2단계 S1 날씨 연동
--
--  - 수집: scripts/fetch_weather.py (service_role, 공공데이터포털 AsosDalyInfoService)
--  - 관측소: 남양주에는 ASOS 관측소가 없어 서울(108)을 사용
--  - 공공데이터라 민감 정보가 아니므로 로그인한(등록된) 모든 역할이 조회 가능.
--    쓰기는 service_role(수집 스크립트)만.
-- =====================================================================

create table if not exists public.weather_daily (
  station_id    int          not null,
  obs_date      date         not null,
  station_name  text         not null,
  temp_avg      numeric(4,1),
  temp_min      numeric(4,1),
  temp_max      numeric(4,1),
  precip_mm     numeric(6,1) not null default 0,   -- 일강수량 (기상청 빈 값 = 강수 없음 = 0)
  snow_cm       numeric(5,1),                       -- 일 최심신적설
  humidity_avg  numeric(4,1),
  wind_avg      numeric(4,1),
  sunshine_hr   numeric(4,1),
  source        text         not null default 'KMA_ASOS',
  fetched_at    timestamptz  not null default now(),
  primary key (station_id, obs_date)
);
comment on table public.weather_daily is '기상청 ASOS 일별 관측 (실제 데이터)';

create index if not exists weather_daily_date on public.weather_daily (obs_date);

alter table public.weather_daily enable row level security;

drop policy if exists "weather_read" on public.weather_daily;
create policy "weather_read" on public.weather_daily
  for select to authenticated
  using ((select private.user_role()) is not null);

revoke all on public.weather_daily from anon;
grant select on public.weather_daily to authenticated;
grant all on public.weather_daily to service_role;

-- ---------------------------------------------------------------------
-- 실제 날씨 반영으로 가상 거래 데이터를 다시 적재(load_supabase_rest.py --reload --tables ...)한 뒤
-- 업로드용 id 시퀀스를 최대 id 다음으로 맞춤 (여러 번 실행해도 안전)
-- ---------------------------------------------------------------------
select setval('public.bank_transactions_id_seq', coalesce((select max(id) from public.bank_transactions), 0) + 1, false);
select setval('public.card_approvals_id_seq',    coalesce((select max(id) from public.card_approvals), 0) + 1, false);
select setval('public.card_settlements_id_seq',  coalesce((select max(id) from public.card_settlements), 0) + 1, false);
select setval('public.tax_invoices_id_seq',      coalesce((select max(id) from public.tax_invoices), 0) + 1, false);
