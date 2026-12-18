import type { Metadata } from "next";
import Link from "next/link";
import { io } from "next/cache";
import { Suspense } from "react";
import { getViewer, EXEC_ROLES } from "@/lib/viewer";
import { getForecastData, type DayWeather } from "@/lib/forecast-data";
import { krw, mmdd, pct, signedPct } from "@/lib/format";
import { STORES, STORE_NAME } from "@/lib/stores";
import { ChartCard, StatTile } from "@/components/ui/Card";
import { NoAccess, TopBar } from "@/components/ui/TopBar";
import { IconTrendUp } from "@/components/ui/Icons";
import { ForecastChart } from "@/components/forecast/ForecastChart";

export const metadata: Metadata = { title: "수요 예측 · E플러스마트 BI" };

export default function ForecastPage({ searchParams }: { searchParams: Promise<{ store?: string }> }) {
  return (
    <main className="mx-auto max-w-6xl px-4 pt-4 pb-16 sm:px-6">
      <Suspense fallback={<Skeleton />}>
        <ForecastView searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

const WD = "일월화수목금토";
const wdOf = (d: string) => WD[new Date(d + "T00:00:00").getDay()];
const SRC_LABEL: Record<DayWeather["src"], string> = { actual: "관측", short: "단기예보", mid: "중기예보", normal: "평년" };

function icon(w: DayWeather): string {
  const sky = w.sky ?? "";
  if ((w.snow ?? 0) >= 1 || sky.includes("눈")) return "❄️";
  if (w.src === "normal") return "📅";
  if ((w.rain ?? 0) >= 5 || (w.rainProb ?? 0) >= 60 || sky.includes("비")) return "🌧️";
  if ((w.rain ?? 0) >= 0.1 || (w.rainProb ?? 0) >= 30) return "🌦️";
  if (sky.includes("흐림")) return "☁️";
  if (sky.includes("구름")) return "⛅";
  if ((w.tmax ?? 10) <= 0) return "🥶";
  return "☀️";
}

function tone(v: number | null): string {
  if (v == null) return "";
  const a = Math.min(1, Math.abs(v) / 0.12);
  const p = Math.round(6 + a * 30);
  return v < 0
    ? `color-mix(in oklab, var(--color-rose-500) ${p}%, transparent)`
    : `color-mix(in oklab, var(--color-emerald-500) ${p}%, transparent)`;
}

async function ForecastView({ searchParams }: { searchParams: Promise<{ store?: string }> }) {
  await io();
  const { supabase, user, profile } = await getViewer();
  const { store: requested } = await searchParams;

  const isExec = !!profile && EXEC_ROLES.includes(profile.role);
  const isManager = profile?.role === "store_manager" && !!profile.store_code;
  if (!isExec && !isManager) {
    return (
      <>
        <TopBar active="/forecast" name={profile?.display_name ?? user.email ?? ""} role={profile?.role} asOf={null} showNav={false} />
        <NoAccess title="수요 예측" role={profile?.role} />
      </>
    );
  }
  const scope = isManager ? profile!.store_code! : STORES.some((s) => s.code === requested) ? requested! : "ALL";
  const scopeName = scope === "ALL" ? "3개 지점 합산" : STORE_NAME[scope];

  let d;
  try {
    d = await getForecastData(supabase, scope);
  } catch (e) {
    return (
      <>
        <TopBar active="/forecast" name={profile!.display_name} role={profile!.role} asOf={null} showNav={isExec} />
        <section className="demo-card mt-6 rounded-2xl border border-hairline p-6">
          <h1 className="text-lg font-bold text-ink">수요 예측을 불러오지 못했습니다</h1>
          <p className="mt-2 text-sm text-ink-2">{e instanceof Error ? e.message : String(e)}</p>
        </section>
      </>
    );
  }
  if (!d.run || !d.total.length) {
    return (
      <>
        <TopBar active="/forecast" name={profile!.display_name} role={profile!.role} asOf={null} showNav={isExec} />
        <section className="demo-card mt-6 rounded-2xl border border-hairline p-6">
          <h1 className="text-lg font-bold text-ink">아직 예측 결과가 없습니다</h1>
          <p className="mt-2 text-sm text-ink-2">
            관리자가 <code>scripts/run_forecast.py</code> 를 실행하면 (매일 새벽 자동 실행) 이 화면에 표시됩니다.
          </p>
        </section>
      </>
    );
  }

  const run = d.run;
  const next7 = d.total.slice(0, 7);
  const sum7 = next7.reduce((s, x) => s + x.pred, 0);
  const base7 = next7.reduce((s, x) => s + (x.baseline ?? 0), 0);
  const totAcc = d.accuracy.find((a) => a.code === "TOTAL");
  const biggest = [...d.total]
    .filter((x) => x.baseline)
    .sort((a, b) => Math.abs(b.pred / b.baseline! - 1) - Math.abs(a.pred / a.baseline! - 1))[0];
  const wByDate = new Map(d.weather.map((w) => [w.date, w]));
  const created = new Date(run.createdAt).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "short", timeStyle: "short" });
  const fcDays = d.weather.filter((w) => w.src === "short" || w.src === "mid").length;

  return (
    <>
      <TopBar active="/forecast" name={profile!.display_name} role={profile!.role} asOf={run.dataUntil} showNav={isExec} />

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <h1 className="flex items-center gap-2.5 text-xl font-bold tracking-tight text-ink">
          <span aria-hidden className="flex size-8 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500 to-indigo-600 text-white shadow-sm">
            <IconTrendUp className="size-4" />
          </span>
          수요 예측 · {scopeName}
        </h1>
        {isExec && (
          <nav aria-label="지점 선택" className="flex rounded-xl border border-hairline bg-surface p-1 text-sm shadow-xs">
            {[{ code: "ALL", name: "전체", slot: -1 }, ...STORES].map((s) => (
              <Link
                key={s.code}
                href={s.code === "ALL" ? "/forecast" : `/forecast?store=${s.code}`}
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
        <Link
          href={scope === "ALL" ? "/weather" : `/weather?store=${scope}`}
          className="rounded-full bg-sky-500/10 px-3 py-1 text-xs font-semibold text-sky-700 ring-1 ring-sky-500/30 transition-colors hover:bg-sky-500/20 dark:text-sky-300"
        >
          날씨 분석 →
        </Link>
      </div>

      <p className="mt-3 rounded-xl border border-violet-200/80 bg-violet-50/80 px-4 py-2.5 text-xs leading-relaxed text-violet-900 dark:border-violet-500/30 dark:bg-violet-950/40 dark:text-violet-100">
        <b>시뮬레이션:</b> 매출은 가상 데이터이고, 날씨는 기상청 실제 관측·예보입니다. 대분류 순매출을 요일·계절·명절·행사·날씨로 예측합니다.
        예측 생성 {created} · 매출 {run.dataUntil}까지 학습 · 예측 {run.from} ~ {run.to}
        {fcDays === 0 && " · 기상청 예보가 아직 없어 평년 날씨로 계산했습니다"}
      </p>

      {/* 날씨 띠 */}
      <section aria-label="예측 기간 날씨" className="mt-4 flex gap-2 overflow-x-auto pb-1">
        {d.weather.map((w) => (
          <div key={w.date} className="demo-card min-w-[84px] flex-1 rounded-xl border border-hairline/80 px-2 py-2 text-center text-[11px]">
            <div className="font-semibold text-ink">
              {mmdd(w.date)} ({wdOf(w.date)})
            </div>
            <div className="mt-0.5 text-lg leading-none" aria-hidden>
              {icon(w)}
            </div>
            <div className="tabular mt-1 text-ink">
              {w.tmin != null && w.tmax != null ? `${Math.round(w.tmin)}°/${Math.round(w.tmax)}°` : "–"}
            </div>
            <div className="tabular text-ink-2">
              {w.rain != null && w.rain >= 0.1
                ? `${w.rain}mm`
                : w.rainProb != null
                  ? `${w.src === "normal" ? "비 온 날 " : "강수 "}${w.rainProb}%`
                  : w.src === "actual"
                    ? "비 없음"
                    : ""}
            </div>
            <div className="mt-1 inline-block rounded-full bg-surface-2 px-1.5 py-0.5 text-[10px] text-ink-2">{SRC_LABEL[w.src]}</div>
          </div>
        ))}
      </section>

      <section className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <StatTile
          accent="indigo"
          label={`향후 7일 예측 매출 (${mmdd(next7[0].date)}~${mmdd(next7[next7.length - 1].date)})`}
          value={krw(sum7)}
          delta={base7 ? sum7 / base7 - 1 : null}
          deltaLabel="기준(최근 4주 같은 요일) 대비"
        />
        <StatTile
          accent="emerald"
          label="예측 오차 (최근 91일 백테스트)"
          value={totAcc ? pct(totAcc.model) : "–"}
          note={totAcc ? `기준 방식 ${pct(totAcc.base)} → 오차 ${pct(1 - totAcc.model / totAcc.base, 0)} 감소 · MAPE` : undefined}
        />
        <StatTile
          accent="amber"
          label="기준과 가장 다른 날"
          value={biggest ? `${mmdd(biggest.date)} (${wdOf(biggest.date)}) ${signedPct(biggest.pred / biggest.baseline! - 1)}` : "–"}
          note={
            biggest
              ? (() => {
                  const w = wByDate.get(biggest.date);
                  return `${w ? `${icon(w)} ${SRC_LABEL[w.src]}` : ""} · 예측 ${krw(biggest.pred)} vs 기준 ${krw(biggest.baseline)}`;
                })()
              : undefined
          }
        />
      </section>

      <div className="mt-4">
        <ChartCard
          accent="indigo"
          title="최근 4주 실제 + 향후 예측"
          subtitle="실선 = 실제 매출 · 점선 = 예측(중앙값) · 띠 = 80% 범위 · 회색 네모 = 기준 방식"
          table={{
            columns: ["날짜", "날씨", "예측", "80% 범위", "기준", "기준 대비"],
            rows: d.total.map((x) => {
              const w = wByDate.get(x.date)!;
              return [
                `${x.date} (${wdOf(x.date)})`,
                `${icon(w)} ${SRC_LABEL[w.src]}`,
                krw(x.pred),
                `${krw(x.lo)} ~ ${krw(x.hi)}`,
                krw(x.baseline),
                x.baseline ? signedPct(x.pred / x.baseline - 1) : "–",
              ];
            }),
          }}
        >
          <ForecastChart actual={d.actual} forecast={d.total} />
        </ChartCard>
      </div>

      <div className="mt-4">
        <ChartCard
          accent="violet"
          title="대분류별 일 예측 매출"
          subtitle="칸 = 예측 순매출 · 색 = 기준(최근 4주 같은 요일) 대비 (초록 많이 · 빨강 적게) → 발주량 조정의 출발점"
        >
          <div className="overflow-x-auto rounded-xl border border-hairline">
            <table className="tabular w-full min-w-[720px] text-xs">
              <thead className="bg-surface-2 text-ink-2">
                <tr className="border-b border-hairline">
                  <th className="sticky left-0 bg-surface-2 px-3 py-2 text-left font-semibold">대분류</th>
                  {d.total.map((x) => (
                    <th key={x.date} className="px-2 py-2 text-right font-semibold whitespace-nowrap">
                      {mmdd(x.date)}({wdOf(x.date)}) {icon(wByDate.get(x.date)!)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {d.cats.map((c) => (
                  <tr key={c.code} className="border-b border-hairline/60 last:border-0">
                    <td className="sticky left-0 bg-surface px-3 py-2 font-medium whitespace-nowrap text-ink">{c.name}</td>
                    {c.days.map((x) => {
                      const v = x.baseline ? x.pred / x.baseline - 1 : null;
                      return (
                        <td key={x.date} className="px-2 py-1.5 text-right" style={{ background: tone(v) }}>
                          <div className="font-semibold text-ink">{krw(x.pred)}</div>
                          <div className="text-[10px] text-ink-2">{signedPct(v, 0)}</div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
                <tr className="bg-surface-2/70 font-semibold">
                  <td className="sticky left-0 bg-surface-2 px-3 py-2 text-ink">합계</td>
                  {d.total.map((x) => (
                    <td key={x.date} className="px-2 py-2 text-right text-ink">
                      {krw(x.pred)}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        </ChartCard>
      </div>

      <div className="mt-4">
        <ChartCard
          accent="emerald"
          title="예측 정확도 (백테스트)"
          subtitle={`${d.testFrom} ~ ${d.testTo} 을 떼어 두고 그 이전 데이터로 학습해 맞춰 본 결과 · MAPE(평균 오차율), 낮을수록 정확`}
        >
          <div className="overflow-x-auto rounded-xl border border-hairline">
            <table className="tabular w-full text-sm">
              <thead className="bg-surface-2 text-xs text-ink-2">
                <tr className="border-b border-hairline">
                  <th className="px-3 py-2 text-left font-semibold">구분</th>
                  <th className="px-2 py-2 text-right font-semibold">모델</th>
                  <th className="px-2 py-2 text-right font-semibold">기준 (최근 4주 같은 요일)</th>
                  <th className="px-3 py-2 text-right font-semibold">오차 감소</th>
                </tr>
              </thead>
              <tbody>
                {d.accuracy.map((a) => (
                  <tr key={a.code} className={`border-b border-hairline/60 last:border-0 ${a.code === "TOTAL" ? "font-semibold" : ""}`}>
                    <td className="px-3 py-2 text-ink">{a.name}</td>
                    <td className="px-2 py-2 text-right text-ink">{pct(a.model)}</td>
                    <td className="px-2 py-2 text-right text-ink-2">{pct(a.base)}</td>
                    <td className="px-3 py-2 text-right text-ink">{a.base ? pct(1 - a.model / a.base, 0) : "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-ink-2">
            백테스트는 그 날의 <b>실제 관측 날씨</b>로 계산했습니다. 실제 운영에서는 예보가 빗나가는 만큼 오차가 조금 커집니다.
            가상 매출이 날씨 규칙을 따라 만들어졌기 때문에 이 정확도는 실제 성과를 뜻하지 않습니다. 실제 POS 데이터 연결 후 다시 측정합니다.
          </p>
        </ChartCard>
      </div>

      <p className="mt-4 text-[11px] leading-relaxed text-ink-2">
        <b>예측 방법</b> · 지점·대분류마다 log(순매출)을 요일, 계절, 추세, 공휴일, 설·추석 전후, 급여일, 김장철, 행사, 강수·눈·기온 구간으로 설명하는 회귀 모델.
        예측일 날씨는 관측 → 기상청 단기예보(3일) → 중기예보(4~10일, 강수확률만큼 비 오는 경우를 가중) → 평년(과거 같은 시기) 순으로 씁니다.
        범위는 과거 오차로 계산한 80% 구간입니다.
      </p>
    </>
  );
}

function Skeleton() {
  return (
    <div className="animate-pulse space-y-4 pt-2">
      <div className="h-14 rounded-2xl bg-surface-2" />
      <div className="h-24 rounded-2xl bg-surface-2" />
      <div className="grid gap-4 sm:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-32 rounded-2xl bg-surface-2" />
        ))}
      </div>
      <div className="h-80 rounded-2xl bg-surface-2" />
    </div>
  );
}
