import type { Metadata } from "next";
import Link from "next/link";
import { io } from "next/cache";
import { Suspense } from "react";
import { getViewer, EXEC_ROLES } from "@/lib/viewer";
import { getForecastData, type DayWeather } from "@/lib/forecast-data";
import { itemsForMonth, FRESH_CATS } from "@/lib/fresh-items";
import { STORES, STORE_NAME } from "@/lib/stores";
import { loadPriceSignals } from "@/lib/price-signals";
import { NoAccess, TopBar } from "@/components/ui/TopBar";
import { IconBasket } from "@/components/ui/Icons";
import { OrderingSimulator, type CatDay, type DayNote } from "@/components/ordering/OrderingSimulator";

export const metadata: Metadata = { title: "신선 발주 · E플러스마트 BI" };

export default function OrderingPage({ searchParams }: { searchParams: Promise<{ store?: string }> }) {
  return (
    <main className="mx-auto max-w-6xl px-4 pt-4 pb-16 sm:px-6">
      <Suspense fallback={<div className="mt-6 h-96 animate-pulse rounded-2xl bg-surface-2" />}>
        <OrderingView searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

const SIM_DAYS = 7;

function weatherLabel(w: DayWeather | undefined): string {
  if (!w) return "";
  const t = w.tmin != null && w.tmax != null ? `${Math.round(w.tmin)}°/${Math.round(w.tmax)}°` : "";
  let s = "";
  if ((w.snow ?? 0) >= 1) s = "눈";
  else if ((w.rain ?? 0) >= 5 || (w.rainProb ?? 0) >= 60) s = "비";
  else if (w.src === "normal") s = "평년 날씨";
  else s = "맑음·흐림";
  return [s, t].filter(Boolean).join(" ");
}

async function OrderingView({ searchParams }: { searchParams: Promise<{ store?: string }> }) {
  await io();
  const { supabase, user, profile } = await getViewer();
  const { store: requested } = await searchParams;

  const isExec = !!profile && EXEC_ROLES.includes(profile.role);
  const isManager = profile?.role === "store_manager" && !!profile.store_code;
  if (!isExec && !isManager) {
    return (
      <>
        <TopBar active="/ordering" name={profile?.display_name ?? user.email ?? ""} role={profile?.role} asOf={null} showNav={false} />
        <NoAccess title="신선 발주" role={profile?.role} />
      </>
    );
  }
  const store = isManager ? profile!.store_code! : STORES.some((s) => s.code === requested) ? requested! : STORES[0].code;

  let d;
  try {
    d = await getForecastData(supabase, store);
  } catch (e) {
    d = null;
    console.error(e);
  }
  const head = <TopBar active="/ordering" name={profile!.display_name} role={profile!.role} asOf={d?.run?.dataUntil ?? null} showNav={isExec} />;
  if (!d?.run || !d.cats.length) {
    return (
      <>
        {head}
        <section className="demo-card mt-6 rounded-2xl border border-hairline p-6">
          <h1 className="text-lg font-bold text-ink">아직 수요 예측 결과가 없습니다</h1>
          <p className="mt-2 text-sm text-ink-2">신선 발주는 수요 예측(<code>scripts/run_forecast.py</code>) 결과를 사용합니다.</p>
        </section>
      </>
    );
  }

  const cats: Record<string, CatDay[]> = {};
  for (const c of d.cats) {
    if ((FRESH_CATS as readonly string[]).includes(c.code)) {
      cats[c.code] = c.days.slice(0, SIM_DAYS).map(({ date, pred, lo, hi, baseline }) => ({ date, pred, lo, hi, baseline }));
    }
  }
  const dates = d.total.slice(0, SIM_DAYS).map((x) => x.date);
  const wBy = new Map(d.weather.map((w) => [w.date, w]));
  const notes: DayNote[] = dates.map((date) => ({ date, label: weatherLabel(wBy.get(date)) }));
  const month = Number((dates[0] ?? d.run.from).slice(5, 7));
  const items = itemsForMonth(month);
  const prices = await loadPriceSignals(supabase);

  return (
    <>
      {head}
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <h1 className="flex items-center gap-2.5 text-xl font-bold tracking-tight text-ink">
          <span aria-hidden className="flex size-8 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-sm">
            <IconBasket className="size-4" />
          </span>
          신선 발주 시뮬레이터 · {STORE_NAME[store]}
        </h1>
        {isExec && (
          <nav aria-label="지점 선택" className="flex rounded-xl border border-hairline bg-surface p-1 text-sm shadow-xs">
            {STORES.map((s) => (
              <Link
                key={s.code}
                href={`/ordering?store=${s.code}`}
                aria-current={s.code === store ? "page" : undefined}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold transition-all ${
                  s.code === store ? "bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-xs" : "text-ink-2 hover:text-ink"
                }`}
              >
                <span aria-hidden className="size-2 rounded-full" style={{ background: s.code === store ? "#ffffff" : `var(--series-${s.slot + 1})` }} />
                {s.name}
              </Link>
            ))}
          </nav>
        )}
        <Link
          href={`/forecast?store=${store}`}
          className="rounded-full bg-violet-500/10 px-3 py-1 text-xs font-semibold text-violet-700 ring-1 ring-violet-500/30 transition-colors hover:bg-violet-500/20 dark:text-violet-300"
        >
          수요 예측 →
        </Link>
      </div>

      <p className="mt-3 rounded-xl border border-emerald-200/80 bg-emerald-50/80 px-4 py-2.5 text-xs leading-relaxed text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-950/40 dark:text-emerald-100">
        <b>시뮬레이션:</b> 품목·원가·판가·유통기한·품목 비중은 <b>가정값</b>이고 매출은 가상입니다. 날씨만 기상청 실제 자료입니다.
        향후 {dates.length}일 대분류 수요 예측을 품목으로 나눠, <b>기존 방식</b>(최근 4주 같은 요일 + 여유분)과 <b>AI 발주</b>(예측 + 마진·폐기 손익 균형)를
        같은 수요 시나리오에서 비교합니다. 실제 도입 시 고객 품목 마스터와 품목별 판매·폐기 기록으로 바꿉니다.
      </p>

      <OrderingSimulator storeName={STORE_NAME[store]} items={items} cats={cats} notes={notes} prices={prices} />
    </>
  );
}
