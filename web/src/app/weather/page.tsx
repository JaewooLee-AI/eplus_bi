import type { Metadata } from "next";
import Link from "next/link";
import { io } from "next/cache";
import { Suspense } from "react";
import { getViewer, EXEC_ROLES } from "@/lib/viewer";
import { getWeatherData, type DayRow, type Weather } from "@/lib/weather-data";
import { krw, mmdd, pct, signedPct } from "@/lib/format";
import { STORES, STORE_NAME } from "@/lib/stores";
import { ChartCard, StatTile } from "@/components/ui/Card";
import { NoAccess, TopBar } from "@/components/ui/TopBar";
import { IconWeather } from "@/components/ui/Icons";
import { BucketBars, TempScatter } from "@/components/weather/WeatherCharts";

export const metadata: Metadata = { title: "날씨 분석 · E플러스마트 BI" };

export default function WeatherPage({ searchParams }: { searchParams: Promise<{ store?: string }> }) {
  return (
    <main className="mx-auto max-w-6xl px-4 pt-4 pb-16 sm:px-6">
      <Suspense fallback={<Skeleton />}>
        <WeatherView searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

const WD = "일월화수목금토";
const wdOf = (d: string) => new Date(d + "T00:00:00").getDay();

function icon(w: Weather | null): string {
  if (!w) return "·";
  if (w.snow >= 1) return "❄️";
  if (w.rain >= 5) return "🌧️";
  if (w.rain >= 0.1) return "🌦️";
  if (w.tmax >= 33) return "🔥";
  if (w.tmax <= 0) return "🥶";
  return "☀️";
}

/** 평소 대비 % → 배경 (±15% 에서 최대 농도). 숫자는 항상 함께 표시 */
function tone(v: number | null): string {
  if (v == null) return "";
  const a = Math.min(1, Math.abs(v) / 0.15);
  const pctA = Math.round(8 + a * 30);
  return v < 0
    ? `color-mix(in oklab, var(--color-rose-500) ${pctA}%, transparent)`
    : `color-mix(in oklab, var(--color-emerald-500) ${pctA}%, transparent)`;
}

async function WeatherView({ searchParams }: { searchParams: Promise<{ store?: string }> }) {
  await io();
  const { supabase, user, profile } = await getViewer();
  const { store: requested } = await searchParams;

  const isExec = !!profile && EXEC_ROLES.includes(profile.role);
  const isManager = profile?.role === "store_manager" && !!profile.store_code;
  if (!isExec && !isManager) {
    return (
      <>
        <TopBar active="/weather" name={profile?.display_name ?? user.email ?? ""} role={profile?.role} asOf={null} showNav={false} />
        <NoAccess title="날씨 분석" role={profile?.role} />
      </>
    );
  }
  // 점장은 본인 지점만, 경영진은 전체(합산) 또는 지점 선택
  const scope = isManager ? profile!.store_code! : STORES.some((s) => s.code === requested) ? requested! : "ALL";
  const scopeName = scope === "ALL" ? "3개 지점 합산" : STORE_NAME[scope];

  let d;
  try {
    d = await getWeatherData(supabase, scope);
  } catch (e) {
    return (
      <>
        <TopBar active="/weather" name={profile!.display_name} role={profile!.role} asOf={null} showNav={isExec} />
        <section className="demo-card mt-6 rounded-2xl border border-hairline p-6">
          <h1 className="text-lg font-bold text-ink">날씨 분석 데이터를 불러오지 못했습니다</h1>
          <p className="mt-2 text-sm text-ink-2">{e instanceof Error ? e.message : String(e)}</p>
        </section>
      </>
    );
  }

  if (!d.weatherAsOf) {
    return (
      <>
        <TopBar active="/weather" name={profile!.display_name} role={profile!.role} asOf={d.asOf} showNav={isExec} />
        <section className="demo-card mt-6 rounded-2xl border border-hairline p-6">
          <h1 className="text-lg font-bold text-ink">날씨 데이터가 아직 없습니다</h1>
          <p className="mt-2 text-sm text-ink-2">
            관리자가 <code>scripts/fetch_weather.py --upload</code> 로 기상청 관측 자료를 먼저 넣어야 합니다.
          </p>
        </section>
      </>
    );
  }

  const byKey = Object.fromEntries([...d.rain, ...d.temp, d.snow].map((b) => [b.key, b]));
  const rainy = (() => {
    // 비 5mm 이상 = rain + heavy 구간의 일수 가중 평균
    const bs = [byKey.rain, byKey.heavy].filter((b) => b.days && b.sales != null);
    const days = bs.reduce((s, b) => s + b.days, 0);
    return {
      days,
      sales: days ? bs.reduce((s, b) => s + b.sales! * b.days, 0) / days : null,
      customers: days ? bs.reduce((s, b) => s + (b.customers ?? 0) * b.days, 0) / days : null,
      delivery: days ? bs.reduce((s, b) => s + (b.deliveryShare ?? 0) * b.days, 0) / days : null,
    };
  })();

  // 최근 6주 달력 (월요일 시작)
  const recent = d.days.slice(-42);
  const firstWd = (wdOf(recent[0].date) + 6) % 7;
  const scatter = d.days
    .filter((r): r is DayRow & { w: Weather; idx: number } => !!r.w && r.idx != null && r.w.snow < 1)
    .map((r) => ({ date: r.date, tmax: r.w.tmax, idx: r.idx, rain: r.w.rain }));

  const tempBuckets = [...d.temp, d.snow];

  return (
    <>
      <TopBar active="/weather" name={profile!.display_name} role={profile!.role} asOf={d.asOf} showNav={isExec} />

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <h1 className="flex items-center gap-2.5 text-xl font-bold tracking-tight text-ink">
          <span aria-hidden className="flex size-8 items-center justify-center rounded-xl bg-gradient-to-br from-sky-500 to-indigo-600 text-white shadow-sm">
            <IconWeather className="size-4" />
          </span>
          날씨 분석 · {scopeName}
        </h1>
        {isExec && (
          <nav aria-label="지점 선택" className="flex rounded-xl border border-hairline bg-surface p-1 text-sm shadow-xs">
            {[{ code: "ALL", name: "전체", slot: -1 }, ...STORES].map((s) => (
              <Link
                key={s.code}
                href={s.code === "ALL" ? "/weather" : `/weather?store=${s.code}`}
                aria-current={s.code === scope ? "page" : undefined}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold transition-all ${
                  s.code === scope ? "bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-xs" : "text-ink-2 hover:text-ink"
                }`}
              >
                {s.slot >= 0 && (
                  <span aria-hidden className="size-2 rounded-full" style={{ background: s.code === scope ? "#ffffff" : `var(--series-${s.slot + 1})` }} />
                )}
                {s.name}
              </Link>
            ))}
          </nav>
        )}
      </div>

      <p className="mt-3 rounded-xl border border-sky-200/80 bg-sky-50/80 px-4 py-2.5 text-xs leading-relaxed text-sky-900 dark:border-sky-500/30 dark:bg-sky-950/40 dark:text-sky-100">
        <b>날씨는 실제</b> 기상청 관측값(ASOS {d.stationName} 관측소, {d.weatherAsOf}까지)이고, <b>매출은 가상 데이터(시뮬레이션)</b>입니다.
        숫자는 시연용이며 실제 고객 POS 데이터를 연결하면 같은 방식으로 다시 계산됩니다.
        분석 기간 {d.from} ~ {d.asOf}.
      </p>

      {/* 핵심 숫자 */}
      <section className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile
          accent="cyan"
          label="비 오는 날 (5mm 이상) 매출"
          value={signedPct(rainy.sales)}
          note={`평소 대비 · ${rainy.days}일 평균 · 객수 ${signedPct(rainy.customers)}`}
        />
        <StatTile
          accent="rose"
          label="많은 비 (30mm 이상) 매출"
          value={signedPct(byKey.heavy.sales)}
          note={`평소 대비 · ${byKey.heavy.days}일 평균`}
        />
        <StatTile
          accent="violet"
          label="한파·눈 오는 날 매출"
          value={`${signedPct(byKey.cold.sales)} · ${signedPct(byKey.snow.sales)}`}
          note={`한파(최고 0℃ 이하) ${byKey.cold.days}일 · 눈 쌓인 날 ${byKey.snow.days}일`}
        />
        <StatTile
          accent="amber"
          label="비 오는 날 배달 비중"
          value={pct(rainy.delivery)}
          note={`비 없는 날 ${pct(byKey.none.deliveryShare)} → 배달 주문이 늘어남`}
        />
      </section>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <ChartCard
          accent="cyan"
          title="강수량별 매출"
          subtitle="평소(앞뒤 4주 같은 요일) 대비 · 공휴일·명절 직전 제외"
          table={{
            columns: ["강수", "일수", "매출", "객수", "배달 비중"],
            rows: d.rain.map((b) => [b.label, `${b.days}일`, signedPct(b.sales), signedPct(b.customers), pct(b.deliveryShare)]),
          }}
        >
          <BucketBars buckets={d.rain} label="강수량 구간별 평소 대비 매출" />
        </ChartCard>
        <ChartCard
          accent="violet"
          title="기온별 매출"
          subtitle="비·눈 없는 날의 최고기온 구간 · 평소 대비 · 마지막 줄은 눈 쌓인 날"
          table={{
            columns: ["기온", "일수", "매출", "객수", "배달 비중"],
            rows: tempBuckets.map((b) => [b.label, `${b.days}일`, signedPct(b.sales), signedPct(b.customers), pct(b.deliveryShare)]),
          }}
        >
          <BucketBars buckets={tempBuckets} label="기온 구간별 평소 대비 매출" />
        </ChartCard>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <ChartCard accent="indigo" title="최고기온 × 매출" subtitle="점 하나 = 하루 · 세로 = 평소 대비 매출 · 눈 쌓인 날 제외">
          <TempScatter points={scatter} />
        </ChartCard>
        <ChartCard accent="emerald" title="대분류별 날씨 민감도" subtitle="평소 대비 대분류 매출 · 발주·진열 조정의 근거">
          <div className="overflow-x-auto rounded-xl border border-hairline">
            <table className="tabular w-full text-sm">
              <thead className="bg-surface-2 text-xs text-ink-2">
                <tr className="border-b border-hairline">
                  <th className="px-3 py-2 text-left font-semibold">대분류</th>
                  <th className="px-2 py-2 text-right font-semibold">🌧️ 비</th>
                  <th className="px-2 py-2 text-right font-semibold">🥶 한파</th>
                  <th className="px-2 py-2 text-right font-semibold">🔥 30℃+</th>
                  <th className="px-3 py-2 text-right font-semibold">❄️ 눈</th>
                </tr>
              </thead>
              <tbody>
                {d.cats.map((c) => (
                  <tr key={c.code} className="border-b border-hairline/60 last:border-0">
                    <td className="px-3 py-2 font-medium text-ink">{c.name}</td>
                    {[c.rain, c.cold, c.hot, c.snow].map((v, i) => (
                      <td key={i} className="px-2 py-2 text-right font-semibold text-ink" style={{ background: tone(v) }}>
                        {signedPct(v)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-ink-2">
            비 = 5mm 이상 · 한파 = 최고 0℃ 이하 · 눈 = 1cm 이상 쌓인 날. 3일 미만이면 “–”.
          </p>
        </ChartCard>
      </div>

      {/* 최근 6주 날씨 달력 */}
      <div className="mt-4">
        <ChartCard
          accent="amber"
          title="최근 6주 날씨와 매출"
          subtitle="칸 색 = 평소 대비 매출 (초록 높음 · 빨강 낮음) · 기온은 최저/최고"
          table={{
            columns: ["날짜", "날씨", "기온(최저/최고)", "강수", "매출", "평소 대비"],
            rows: [...recent].reverse().map((r) => [
              `${r.date} (${WD[wdOf(r.date)]})${r.holiday ? " " + r.holiday : ""}`,
              icon(r.w),
              r.w ? `${r.w.tmin.toFixed(1)} / ${r.w.tmax.toFixed(1)}℃` : "–",
              r.w ? `${r.w.rain.toFixed(1)}mm${r.w.snow ? ` · 눈 ${r.w.snow}cm` : ""}` : "–",
              krw(r.sales),
              r.idx == null ? "–" : signedPct(r.idx - 1),
            ]),
          }}
        >
          <div className="grid grid-cols-7 gap-1.5 text-center text-[11px]">
            {["월", "화", "수", "목", "금", "토", "일"].map((w) => (
              <div key={w} className="pb-1 font-semibold text-ink-2">
                {w}
              </div>
            ))}
            {Array.from({ length: firstWd }, (_, i) => (
              <div key={"pad" + i} />
            ))}
            {recent.map((r) => {
              const v = r.idx == null ? null : r.idx - 1;
              return (
                <div
                  key={r.date}
                  className="rounded-lg border border-hairline/70 px-1 py-1.5"
                  style={{ background: tone(v) }}
                  title={`${r.date} · 매출 ${krw(r.sales)}${r.w ? ` · ${r.w.tmin}~${r.w.tmax}℃ · 강수 ${r.w.rain}mm` : ""}`}
                >
                  <div className="flex items-center justify-between text-ink-2">
                    <span className="font-semibold">{mmdd(r.date)}</span>
                    <span aria-hidden>{icon(r.w)}</span>
                  </div>
                  <div className="tabular mt-0.5 text-ink-2">
                    {r.w ? `${Math.round(r.w.tmin)}°/${Math.round(r.w.tmax)}°` : "–"}
                    {r.w && r.w.rain >= 0.1 ? ` · ${r.w.rain < 10 ? r.w.rain.toFixed(1) : Math.round(r.w.rain)}mm` : ""}
                  </div>
                  <div className="tabular mt-0.5 font-bold text-ink">{v == null ? (r.holiday ? "휴일" : "–") : signedPct(v, 0)}</div>
                </div>
              );
            })}
          </div>
        </ChartCard>
      </div>

      <p className="mt-4 text-[11px] leading-relaxed text-ink-2">
        <b>평소 대비</b> = 그 날 매출 ÷ 앞뒤 4주 같은 요일 매출의 중앙값 − 1. 요일·계절 차이를 걷어내고 날씨 영향만 보기 위한 방식입니다.
        공휴일과 설·추석 직전 10일은 특수 수요라 비교에서 뺐습니다. 남양주·광주에는 기상청 종관관측소(ASOS)가 없어 가장 가까운 서울 관측소 값을 사용합니다.
      </p>
    </>
  );
}

function Skeleton() {
  return (
    <div className="animate-pulse space-y-4 pt-2">
      <div className="h-14 rounded-2xl bg-surface-2" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-32 rounded-2xl bg-surface-2" />
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="h-72 rounded-2xl bg-surface-2" />
        <div className="h-72 rounded-2xl bg-surface-2" />
      </div>
    </div>
  );
}
