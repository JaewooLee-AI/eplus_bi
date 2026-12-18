import type { Metadata } from "next";
import Link from "next/link";
import { io } from "next/cache";
import { Suspense } from "react";
import { getViewer, EXEC_ROLES } from "@/lib/viewer";
import { getForecastData } from "@/lib/forecast-data";
import { itemsForMonth, FRESH_CATS } from "@/lib/fresh-items";
import { STORES, STORE_NAME } from "@/lib/stores";
import { NoAccess, TopBar } from "@/components/ui/TopBar";
import { IconBell } from "@/components/ui/Icons";
import type { CatDay } from "@/components/ordering/OrderingSimulator";
import { MarkdownBoard } from "@/components/markdown/MarkdownBoard";
import { loadPriceSignals } from "@/lib/price-signals";

export const metadata: Metadata = { title: "마감 세일·알림 · E플러스마트 BI" };

export default function MarkdownPage({ searchParams }: { searchParams: Promise<{ store?: string }> }) {
  return (
    <main className="mx-auto max-w-6xl px-4 pt-4 pb-16 sm:px-6">
      <Suspense fallback={<div className="mt-6 h-96 animate-pulse rounded-2xl bg-surface-2" />}>
        <MarkdownView searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

const SIM_DAYS = 7;


async function MarkdownView({ searchParams }: { searchParams: Promise<{ store?: string }> }) {
  await io();
  const { supabase, user, profile } = await getViewer();
  const { store: requested } = await searchParams;

  const isExec = !!profile && EXEC_ROLES.includes(profile.role);
  const canPick = !!profile && [...EXEC_ROLES, "marketing", "md"].includes(profile.role);
  const isManager = profile?.role === "store_manager" && !!profile.store_code;
  if (!canPick && !isManager) {
    return (
      <>
        <TopBar active="/markdown" name={profile?.display_name ?? user.email ?? ""} role={profile?.role} asOf={null} showNav={false} />
        <NoAccess title="마감 세일·알림" role={profile?.role} />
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
  const head = <TopBar active="/markdown" name={profile!.display_name} role={profile!.role} asOf={d?.run?.dataUntil ?? null} showNav={isExec} />;
  if (!d?.run || !d.cats.length) {
    return (
      <>
        {head}
        <section className="demo-card mt-6 rounded-2xl border border-hairline p-6">
          <h1 className="text-lg font-bold text-ink">아직 수요 예측 결과가 없습니다</h1>
          <p className="mt-2 text-sm text-ink-2">마감 세일·알림은 수요 예측(<code>scripts/run_forecast.py</code>) 결과를 사용합니다.</p>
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
  const month = Number((dates[0] ?? d.run.from).slice(5, 7));
  const items = itemsForMonth(month);
  const prices = await loadPriceSignals(supabase);

  return (
    <>
      {head}
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <h1 className="flex items-center gap-2.5 text-xl font-bold tracking-tight text-ink">
          <span aria-hidden className="flex size-8 items-center justify-center rounded-xl bg-gradient-to-br from-rose-500 to-orange-500 text-white shadow-sm">
            <IconBell className="size-4" />
          </span>
          마감 세일·점장 알림 · {STORE_NAME[store]}
        </h1>
        {canPick && (
          <nav aria-label="지점 선택" className="flex rounded-xl border border-hairline bg-surface p-1 text-sm shadow-xs">
            {STORES.map((s) => (
              <Link
                key={s.code}
                href={`/markdown?store=${s.code}`}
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
          href={`/ordering?store=${store}`}
          className="rounded-full bg-violet-500/10 px-3 py-1 text-xs font-semibold text-violet-700 ring-1 ring-violet-500/30 transition-colors hover:bg-violet-500/20 dark:text-violet-300"
        >
          신선 발주 →
        </Link>
      </div>

      <p className="mt-3 rounded-xl border border-rose-200/80 bg-rose-50/80 px-4 py-2.5 text-xs leading-relaxed text-rose-900 dark:border-rose-500/30 dark:bg-rose-950/40 dark:text-rose-100">
        <b>시뮬레이션:</b> 오늘 재고는 실제 재고가 아니라 <b>가상으로 재현한 값</b>이고, 품목·원가·판가·유통기한은 가정값입니다. 날씨만 기상청 실제 자료입니다.
        매일 아침 수요 예측이 갱신되면, 오늘 마감 세일 후보와 내일 발주 조정을 점장에게 보낼 알림 문구로 정리합니다.
      </p>

      <MarkdownBoard storeCode={store} storeName={STORE_NAME[store]} items={items} cats={cats} weather={d.weather.filter((w) => dates.includes(w.date))} prices={prices} />
    </>
  );
}
