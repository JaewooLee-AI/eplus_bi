-- =====================================================================
-- 021 · 농축수산물 소매 시세 (KAMIS)  — 2단계 S5 시세 매일 자동 갱신
--
--  - market_prices : 수집일(collected_on)별 KAMIS 일별 부류별 소매가 스냅숏
--                    (scripts/fetch_prices.py, 매일 아침 GitHub Actions)
--                    부류마다 의정부 우선·없으면 서울, 당일 미조사면 직전 조사일 (survey_date·region 에 기록)
--                    이력은 남겨 두어 나중에 시세 추세·원가 분석에 사용
--
--  권한: 쓰기는 service_role(배치)만. 읽기는 등록 사용자 전체 (공개 시세 자료)
-- =====================================================================

create table if not exists public.market_prices (
  collected_on date        not null,              -- 수집한 날 (KST)
  cat          text        not null,              -- 채소/과일/축산/수산
  item         text        not null,              -- KAMIS 품목명
  kind         text        not null default '',   -- 품종
  rank         text        not null default '',   -- 등급
  unit         text,
  survey_date  date        not null,              -- KAMIS 조사일
  region       text        not null,              -- 의정부/서울
  day          numeric(12,1),                     -- 당일
  prev_day     numeric(12,1),                     -- 1일 전
  week         numeric(12,1),                     -- 1주 전
  two_weeks    numeric(12,1),                     -- 2주 전
  month        numeric(12,1),                     -- 1개월 전
  year         numeric(12,1),                     -- 1년 전
  normal       numeric(12,1),                     -- 평년
  fetched_at   timestamptz not null default now(),
  primary key (collected_on, cat, item, kind, rank)
);
comment on table public.market_prices is 'KAMIS 농축수산물 소매 시세 (수집일별 스냅숏)';

create index if not exists market_prices_collected_idx on public.market_prices (collected_on desc);

alter table public.market_prices enable row level security;

drop policy if exists "mp_read" on public.market_prices;
create policy "mp_read" on public.market_prices for select to authenticated
  using ((select private.user_role()) is not null);

revoke all on public.market_prices from public, anon;
grant select on public.market_prices to authenticated;
grant all on public.market_prices to service_role;
