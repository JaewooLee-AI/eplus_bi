import { io } from "next/cache";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getViewer } from "@/lib/viewer";
import { NoAccess, TopBar } from "@/components/ui/TopBar";
import { getDashboardData } from "@/lib/dashboard-data";
import { krw, pct, ym } from "@/lib/format";
import { STORE_NAME } from "@/lib/stores";
import { ChartCard, StatTile } from "@/components/ui/Card";
import { AlertFeed } from "@/components/ui/AlertFeed";
import { StoreTable } from "@/components/ui/StoreTable";
import { IconCashflow, IconShieldAlert, IconTrendUp, IconWallet } from "@/components/ui/Icons";
import { BalanceForecastChart } from "@/components/charts/BalanceForecastChart";
import { WaterfallChart } from "@/components/charts/WaterfallChart";
import { MonthlySalesChart, StoreMarginChart } from "@/components/charts/StoreCharts";
import { RankedBars } from "@/components/charts/RankedBars";
import { SalesCalendar } from "@/components/charts/SalesCalendar";

export default function Page() {
  return (
    <main className="mx-auto max-w-6xl px-4 pt-4 pb-16 sm:px-6">
      <Suspense fallback={<Skeleton />}>
        <Dashboard />
      </Suspense>
    </main>
  );
}

async function Dashboard() {
  // 요청 시점 렌더링 (Supabase 인증이 내부에서 Date.now()를 읽음)
  await io();
  const { supabase, user, profile, canViewFinance } = await getViewer();
  if (profile?.role === "store_manager") redirect("/store"); // 점장의 첫 화면 = 본인 지점
  if (!canViewFinance || !profile) {
    return (
      <>
        <TopBar active="/" name={profile?.display_name ?? user.email ?? ""} role={profile?.role} asOf={null} showNav={false} />
        <NoAccess title="경영 대시보드" role={profile?.role} />
      </>
    );
  }

  const d = await getDashboardData(supabase);
  const k = d.kpi;
  const curMonth = k.as_of.slice(0, 7) + "-01";
  const allMonths = [...new Set(d.pnl.map((p) => p.month))].sort();
  const fullMonths = allMonths.filter((m) => m < curMonth);
  const ytdMonths = fullMonths.filter((m) => m.startsWith(k.as_of.slice(0, 4)));
  const totalCost = d.costByCategory.reduce((s, c) => s + c.amount, 0);
  const minFc = d.forecast.reduce((m, f) => (f.projected_balance < m.projected_balance ? f : m), d.forecast[0]);
  const highAlerts = d.alerts.filter((a) => a.severity === "high");

  return (
    <>
      <TopBar active="/" name={profile.display_name} role={profile.role} asOf={k.as_of} />
      <h1 className="sr-only">경영 대시보드</h1>

      {/* 1. 핵심 숫자 */}
      <section className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-[1.45fr_1fr_1fr_1fr]">
        <div className="hero-gradient relative flex flex-col justify-between overflow-hidden rounded-2xl p-6 text-white sm:col-span-2 lg:col-span-1">
          <div aria-hidden className="pointer-events-none absolute -top-10 -right-10 size-40 rounded-full bg-white/12 blur-2xl" />
          <div aria-hidden className="pointer-events-none absolute -bottom-10 -left-8 size-36 rounded-full bg-cyan-300/20 blur-2xl" />
          <div className="relative">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-indigo-100">전사 현금 잔액 (9개 계좌)</p>
              <span className="flex size-8 items-center justify-center rounded-xl bg-white/15 backdrop-blur-sm">
                <IconWallet className="size-4 text-white" />
              </span>
            </div>
            <p className="tabular mt-2 text-4xl font-bold tracking-tight text-white sm:text-[42px]">{krw(k.total_balance)}</p>
          </div>
          <div className="relative mt-4 flex flex-wrap items-center gap-2 text-[11px] font-medium text-white/95">
            <span className="tabular rounded-full bg-white/18 px-2.5 py-1 backdrop-blur-md">본사 통합자금 {krw(k.hq_main_balance)}</span>
            <span className="tabular rounded-full bg-white/18 px-2.5 py-1 backdrop-blur-md">경보선 {krw(k.min_balance)}</span>
          </div>
        </div>
        <StatTile
          accent="emerald"
          icon={<IconTrendUp className="size-4" />}
          label={`${Number(k.as_of.slice(5, 7))}월 매출 (${Number(k.as_of.slice(8, 10))}일까지)`}
          value={krw(k.mtd_sales)}
          delta={k.ly_mtd_sales ? k.mtd_sales / k.ly_mtd_sales - 1 : null}
          deltaLabel="전년 동기 대비"
        />
        <StatTile
          accent="cyan"
          icon={<IconCashflow className="size-4" />}
          label="이번 달 순현금흐름"
          value={(k.mtd_net_cashflow >= 0 ? "+" : "−") + krw(Math.abs(k.mtd_net_cashflow))}
          delta={k.pm_mtd_net_cashflow ? (k.mtd_net_cashflow - k.pm_mtd_net_cashflow) / Math.abs(k.pm_mtd_net_cashflow) : null}
          deltaLabel="전월 동기 대비"
        />
        <StatTile
          accent={k.forecast_shortage_week ? "rose" : "amber"}
          icon={<IconShieldAlert className="size-4" />}
          label="13주 내 최저 예상 잔액"
          value={krw(k.forecast_min_balance)}
          note={
            k.forecast_shortage_week
              ? `⚠ ${k.forecast_shortage_week} 주 경보선 하회 예상`
              : minFc
                ? `${minFc.week_start} 주 · 경보선 이상 유지`
                : undefined
          }
        />
      </section>

      {/* 2. 경보 요약 띠 */}
      {highAlerts.length > 0 && (
        <a
          href="#alerts"
          className="mt-4 flex items-center gap-3 rounded-2xl bg-gradient-to-r from-rose-600 via-pink-600 to-indigo-600 px-5 py-3 text-sm text-white shadow-md shadow-rose-500/20 transition-all hover:opacity-95"
        >
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white/20 px-2.5 py-0.5 text-xs font-bold whitespace-nowrap backdrop-blur-sm">
            ▲ 긴급 {highAlerts.length}건
          </span>
          <span className="min-w-0 truncate text-white/95">
            {highAlerts
              .slice(0, 3)
              .map((a) => `${a.store_code ? STORE_NAME[a.store_code] : "전사"} ${a.title}`)
              .join(" · ")}
          </span>
          <span className="ml-auto shrink-0 rounded-full bg-white/15 px-2.5 py-0.5 text-xs font-semibold">경보 보기 ↓</span>
        </a>
      )}

      {/* 3. 잔액 추이 + 예측 */}
      <div className="mt-4 grid gap-4 lg:grid-cols-[1.6fr_1fr]">
        <ChartCard
          accent="indigo"
          title="현금 잔액 추이와 13주 예측"
          subtitle="전사 일말 잔액(실선)과 전년 같은 주 흐름 기반 예측(점선). 차입·설비 지출은 예측에서 제외"
          table={{
            columns: ["주 시작", "예상 유입", "예상 유출", "예상 잔액"],
            rows: d.forecast.map((f) => [f.week_start, krw(f.projected_inflow), krw(f.projected_outflow), krw(f.projected_balance)]),
          }}
        >
          <BalanceForecastChart balance={d.balance} forecast={d.forecast} asOf={k.as_of} threshold={k.min_balance} />
        </ChartCard>
        <ChartCard
          accent="cyan"
          title="월간 현금흐름"
          subtitle="기초 잔액에서 기말 잔액까지 무엇이 들어오고 나갔나 (지점 간 이체 제외)"
          table={{
            columns: ["월", "기초", ...(d.waterfall[0]?.steps.map((s) => s.label) ?? []), "기말"],
            rows: d.waterfall.map((w) => [w.month.slice(0, 7), krw(w.opening), ...w.steps.map((s) => krw(s.value)), krw(w.closing)]),
          }}
        >
          <WaterfallChart months={d.waterfall} />
        </ChartCard>
      </div>

      {/* 4. 지점 비교 */}
      <ChartCard
        accent="emerald"
        className="mt-4"
        title="지점 실적 비교"
        subtitle={`올해 완료월 누적, 전년 같은 기간과 비교 · 부가세 포함 현금 기준, 인건비·본사비는 매출 비중으로 배부`}
      >
        <StoreTable pnl={d.pnl} months={ytdMonths} />
      </ChartCard>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <ChartCard
          accent="violet"
          title="지점별 영업이익률"
          subtitle="월별 · 완료월 기준"
          table={{
            columns: ["월", "평내점", "광주점", "퇴계원점"],
            rows: fullMonths.map((m) => [
              ym(m),
              ...["PN", "HP", "TG"].map((s) => {
                const r = d.pnl.find((p) => p.month === m && p.store_code === s);
                return r ? pct(r.operating_profit / r.sales) : "–";
              }),
            ]),
          }}
        >
          <StoreMarginChart pnl={d.pnl} months={fullMonths} />
        </ChartCard>
        <ChartCard
          accent="amber"
          title="지점별 월 매출"
          subtitle="POS 총매출 · 완료월 기준"
          table={{
            columns: ["월", "평내점", "광주점", "퇴계원점"],
            rows: fullMonths.map((m) => [
              ym(m),
              ...["PN", "HP", "TG"].map((s) => krw(d.pnl.find((p) => p.month === m && p.store_code === s)?.sales)),
            ]),
          }}
        >
          <MonthlySalesChart pnl={d.pnl} months={fullMonths} />
        </ChartCard>
      </div>

      {/* 5. 원가 */}
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <ChartCard
          accent="indigo"
          title="부류별 매입 비중"
          subtitle={`${k.as_of.slice(0, 4)}년 누적 세금계산서·계산서 합계 ${krw(totalCost)}`}
        >
          <RankedBars items={d.costByCategory} label="부류별 매입 금액 순위" />
        </ChartCard>
        <ChartCard accent="violet" title="매입처 상위 8곳" subtitle={`${k.as_of.slice(0, 4)}년 누적 · 3개 지점 합산`}>
          <RankedBars items={d.topVendors.map((v) => ({ name: v.name, amount: v.amount, sub: v.category }))} label="매입처 상위 8곳" />
        </ChartCard>
      </div>

      {/* 6. 일매출 패턴 */}
      <ChartCard accent="cyan" className="mt-4" title="일별 매출 패턴" subtitle="최근 1년 · 3개 지점 합계 · 진할수록 매출이 큼 (명절 전 급증, 휴무일 공백)">
        <SalesCalendar days={d.dailySales} />
      </ChartCard>

      {/* 7. 경보 */}
      <div id="alerts" className="scroll-mt-20">
        <ChartCard accent="rose" className="mt-4" title="경보" subtitle="자동 탐지 결과 · 정산 누락, 수수료, 시재, 중복 지급, 자금 부족, 비정상 지출">
          <AlertFeed alerts={d.alerts} />
        </ChartCard>
      </div>

      <p className="mt-8 text-center text-xs text-ink-2">
        DEMO 데이터 · 모든 상호·계좌·인명은 가상입니다 · 기준일 {k.as_of}
      </p>
    </>
  );
}

function Skeleton() {
  return (
    <div className="animate-pulse">
      <div className="h-14 rounded-2xl bg-surface/80 ring-1 ring-hairline" />
      <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-[1.45fr_1fr_1fr_1fr]">
        <div className="h-36 rounded-2xl bg-indigo-500/20 sm:col-span-2 lg:col-span-1" />
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-36 rounded-2xl bg-surface/80 ring-1 ring-hairline" />
        ))}
      </div>
      <div className="mt-4 h-80 rounded-2xl bg-surface/80 ring-1 ring-hairline" />
      <p className="mt-4 text-center text-sm text-ink-2">데이터를 불러오는 중…</p>
    </div>
  );
}
