import type { Metadata } from "next";
import Link from "next/link";
import { io } from "next/cache";
import { Suspense } from "react";
import { getViewer, EXEC_ROLES } from "@/lib/viewer";
import { getStoreData, type DailyRow } from "@/lib/store-data";
import { krw, mmdd, pct, signedPct } from "@/lib/format";
import { STORES, STORE_NAME } from "@/lib/stores";
import { ChartCard, StatTile } from "@/components/ui/Card";
import { NoAccess, TopBar } from "@/components/ui/TopBar";
import { StatusBadge } from "@/components/finance/FinanceTables";
import { CategoryVsLyChart, DailyVsLyChart, MonthlyVsLyChart, type MonthPoint } from "@/components/store/StoreViewCharts";

export const metadata: Metadata = { title: "지점 현황 · E플러스마트 BI" };

export default function StorePage({ searchParams }: { searchParams: Promise<{ store?: string }> }) {
  return (
    <main className="mx-auto max-w-6xl px-4 pt-4 pb-16 sm:px-6">
      <Suspense fallback={<Skeleton />}>
        <StoreView searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

const addDays = (d: string, k: number) => {
  const x = new Date(d + "T00:00:00Z");
  x.setUTCDate(x.getUTCDate() + k);
  return x.toISOString().slice(0, 10);
};
const WD = "일월화수목금토";

async function StoreView({ searchParams }: { searchParams: Promise<{ store?: string }> }) {
  await io();
  const { supabase, user, profile } = await getViewer();
  const { store: requested } = await searchParams;

  const isExec = !!profile && EXEC_ROLES.includes(profile.role);
  const isManager = profile?.role === "store_manager" && !!profile.store_code;
  if (!isExec && !isManager) {
    return (
      <>
        <TopBar active="/store" name={profile?.display_name ?? user.email ?? ""} role={profile?.role} asOf={null} showNav={false} />
        <NoAccess title="지점 현황" role={profile?.role} />
      </>
    );
  }
  // 점장은 항상 본인 지점 (주소의 ?store= 는 무시). 경영진은 선택 가능
  const store = isManager
    ? profile!.store_code!
    : STORES.some((s) => s.code === requested)
      ? requested!
      : "PN";
  const meta = STORES.find((s) => s.code === store)!;

  let d;
  try {
    d = await getStoreData(supabase, store);
  } catch (e) {
    return (
      <>
        <TopBar active="/store" name={profile!.display_name} role={profile!.role} asOf={null} />
        <section className="mt-6 rounded-2xl border border-hairline bg-surface p-6">
          <h1 className="text-lg font-semibold">지점 데이터를 불러오지 못했습니다</h1>
          <p className="mt-2 text-sm text-ink-2">{e instanceof Error ? e.message : String(e)}</p>
        </section>
      </>
    );
  }

  /* --- 파생 지표 */
  const byDate = new Map(d.daily.map((r) => [r.date, r]));
  const today = byDate.get(d.asOf)!;
  const lyOf = (date: string) => byDate.get(addDays(date, -364));
  const monthStart = d.asOf.slice(0, 8) + "01";
  const mtd = d.daily.filter((r) => r.date >= monthStart && r.date <= d.asOf);
  const sum = (rows: DailyRow[], f: (r: DailyRow) => number) => rows.reduce((s, r) => s + f(r), 0);
  const mtdSales = sum(mtd, (r) => r.sales);
  const mtdLy = sum(mtd, (r) => r.ly ?? 0);
  const mtdCust = sum(mtd, (r) => r.customers);
  const mtdLyCust = mtd.reduce((s, r) => s + (lyOf(r.date)?.customers ?? 0), 0);
  const ticket = mtdCust ? mtdSales / mtdCust : 0;
  const lyTicket = mtdLyCust ? mtdLy / mtdLyCust : 0;

  const last56 = d.daily.filter((r) => r.date > addDays(d.asOf, -56) && r.date <= d.asOf);

  // 월별 (올해 vs 364일 전 같은 요일 기준 합) — 최근 13개월
  const mMap = new Map<string, MonthPoint>();
  for (const r of d.daily) {
    const m = r.date.slice(0, 8) + "01";
    const cur = mMap.get(m) ?? { month: m, sales: 0, ly: 0, partial: m === monthStart };
    cur.sales += r.sales;
    cur.ly = r.ly == null ? cur.ly : (cur.ly ?? 0) + r.ly;
    mMap.set(m, cur);
  }
  const months = [...mMap.values()]
    .filter((m) => m.month < monthStart)
    .sort((a, b) => a.month.localeCompare(b.month))
    .map((m) => ({ ...m, ly: m.month >= "2026-01-01" ? m.ly : null }))
    .slice(-12);

  // 결제수단 비중 (이번 달 vs 전년 같은 기간)
  const pay = [
    { name: "카드", f: (r: DailyRow) => r.card },
    { name: "현금", f: (r: DailyRow) => r.cash },
    { name: "지역화폐", f: (r: DailyRow) => r.local },
    { name: "배달앱", f: (r: DailyRow) => r.delivery },
  ];
  const lyMtdRows = mtd.map((r) => lyOf(r.date)).filter((x): x is DailyRow => !!x);
  const lyTotal = sum(lyMtdRows, (r) => r.sales);

  const catTotal = d.categories.reduce((s, c) => s + c.sales, 0);
  const catDisc = d.categories.reduce((s, c) => s + c.discount, 0);

  return (
    <>
      <TopBar active="/store" name={profile!.display_name} role={profile!.role} asOf={d.asOf} showNav={isExec} />

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <h1 className="flex items-center gap-2 text-xl font-semibold text-ink">
          <span aria-hidden className="size-3 rounded-full" style={{ background: `var(--series-${meta.slot + 1})` }} />
          {meta.name} 현황
        </h1>
        {isExec && (
          <nav aria-label="지점 선택" className="flex rounded-md border border-hairline bg-surface p-0.5 text-sm">
            {STORES.map((s) => (
              <Link
                key={s.code}
                href={`/store?store=${s.code}`}
                aria-current={s.code === store ? "page" : undefined}
                className={`rounded px-3 py-1 ${s.code === store ? "bg-ink text-surface" : "text-ink-2 hover:text-ink"}`}
              >
                {s.name}
              </Link>
            ))}
          </nav>
        )}
        <span className="text-xs text-ink-2">POS 매출 · 행사 · 카드 정산 (통장·손익 정보는 표시하지 않음)</span>
      </div>

      {/* 핵심 숫자 */}
      <section className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile
          label={`${mmdd(d.asOf)}(${WD[new Date(d.asOf + "T00:00:00").getDay()]}) 매출`}
          value={krw(today.sales)}
          delta={today.ly ? today.sales / today.ly - 1 : null}
          deltaLabel="전년 같은 요일 대비"
          note={`객수 ${today.customers.toLocaleString("ko-KR")}명`}
        />
        <StatTile
          label={`${Number(d.asOf.slice(5, 7))}월 누적 매출 (${Number(d.asOf.slice(8, 10))}일까지)`}
          value={krw(mtdSales)}
          delta={mtdLy ? mtdSales / mtdLy - 1 : null}
          deltaLabel="전년 같은 기간 대비"
        />
        <StatTile
          label="이번 달 객수 · 객단가"
          value={`${mtdCust.toLocaleString("ko-KR")}명`}
          delta={mtdLyCust ? mtdCust / mtdLyCust - 1 : null}
          deltaLabel="객수 전년비"
          note={`객단가 ${Math.round(ticket).toLocaleString("ko-KR")}원 (전년 ${signedPct(lyTicket ? ticket / lyTicket - 1 : null)})`}
        />
        <a href="#card" className="block">
          <StatTile
            label="카드 정산"
            value={d.cardIssues.length ? `이상 ${d.cardIssues.length}건` : "이상 없음"}
            note={`최근 30일 승인분 · 입금 대기 ${d.cardPending}건 (정상 일정)`}
          />
        </a>
      </section>

      {/* 일매출 · 대분류 */}
      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <ChartCard
          title="최근 8주 일매출"
          subtitle="막대 = 올해, 점선 = 364일 전(같은 요일)"
          table={{
            columns: ["날짜", "매출", "전년 같은 요일", "전년비", "객수"],
            rows: [...last56].reverse().map((r) => [
              `${r.date} (${WD[new Date(r.date + "T00:00:00").getDay()]})${r.holiday ? " " + r.holiday : ""}`,
              krw(r.sales),
              krw(r.ly),
              r.ly ? signedPct(r.sales / r.ly - 1) : "–",
              r.customers.toLocaleString("ko-KR"),
            ]),
          }}
        >
          <DailyVsLyChart days={last56} slot={meta.slot} storeName={meta.name} />
        </ChartCard>
        <ChartCard
          title="대분류별 이번 달 매출"
          subtitle={`${Number(d.asOf.slice(5, 7))}월 1일~${Number(d.asOf.slice(8, 10))}일 · 세로 눈금 = 전년 같은 기간 · 할인 ${krw(catDisc)} (${pct(catTotal ? catDisc / (catTotal + catDisc) : null)})`}
          table={{
            columns: ["대분류", "이번 달", "전년 같은 기간", "전년비", "할인"],
            rows: d.categories.map((c) => [c.name, krw(c.sales), krw(c.ly), c.ly ? signedPct(c.sales / c.ly - 1) : "–", krw(c.discount)]),
          }}
        >
          <CategoryVsLyChart cats={d.categories} slot={meta.slot} storeName={meta.name} />
        </ChartCard>
      </div>

      {/* 월 추이 · 결제수단 */}
      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <ChartCard
          title="월 매출 추이"
          subtitle="최근 12개 완료월 · 실선 = 올해, 점선 = 전년 같은 기간(364일 전 기준) · 설이 25년엔 1월, 26년엔 2월이라 두 달의 전년비가 크게 엇갈립니다"
          table={{
            columns: ["월", "매출", "전년", "전년비"],
            rows: [...months].reverse().map((m) => [m.month.slice(0, 7), krw(m.sales), krw(m.ly), m.ly ? signedPct(m.sales / m.ly - 1) : "–"]),
          }}
        >
          <MonthlyVsLyChart months={months} slot={meta.slot} storeName={meta.name} />
        </ChartCard>
        <ChartCard title="결제수단 비중" subtitle="이번 달 누적 vs 전년 같은 기간 · 현금·지역화폐는 다음 영업일 입금 대상">
          <table className="tabular w-full text-sm">
            <thead className="text-xs text-ink-2">
              <tr className="border-b border-hairline">
                <th className="py-2 text-left font-medium">수단</th>
                <th className="py-2 text-right font-medium">이번 달</th>
                <th className="py-2 text-right font-medium">비중</th>
                <th className="py-2 text-right font-medium">전년 비중</th>
              </tr>
            </thead>
            <tbody>
              {pay.map((p) => {
                const v = sum(mtd, p.f);
                const lv = sum(lyMtdRows, p.f);
                return (
                  <tr key={p.name} className="border-b border-hairline/60">
                    <td className="py-2 text-ink">{p.name}</td>
                    <td className="py-2 text-right text-ink">{krw(v)}</td>
                    <td className="py-2 text-right text-ink">{pct(mtdSales ? v / mtdSales : null)}</td>
                    <td className="py-2 text-right text-ink-2">{pct(lyTotal ? lv / lyTotal : null)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </ChartCard>
      </div>

      {/* 행사 */}
      <div className="mt-4">
        <ChartCard title="행사(전단) 효과" subtitle="행사 기간 일평균 매출 vs 시작 전 28일 중 같은 요일(다른 행사일 제외) 일평균 · 최근 10건">
          <div className="overflow-x-auto">
            <table className="tabular w-full min-w-[640px] text-sm">
              <thead className="text-xs text-ink-2">
                <tr className="border-b border-hairline">
                  <th className="py-2 text-left font-medium">행사</th>
                  <th className="py-2 text-left font-medium">기간</th>
                  <th className="py-2 text-right font-medium">할인율</th>
                  <th className="py-2 text-right font-medium">행사 중 일평균</th>
                  <th className="py-2 text-right font-medium">평소 일평균</th>
                  <th className="py-2 text-right font-medium">증감</th>
                </tr>
              </thead>
              <tbody>
                {d.promos.slice(0, 10).map((p) => (
                  <tr key={p.name + p.start} className="border-b border-hairline/60">
                    <td className="py-2 text-ink">
                      {p.name}
                      {p.end > d.asOf && <span className="ml-1.5 text-xs text-ink-2">· 진행 중</span>}
                    </td>
                    <td className="py-2 whitespace-nowrap text-ink-2">
                      {mmdd(p.start)}~{mmdd(p.end)} ({p.days}일)
                    </td>
                    <td className="py-2 text-right text-ink">{pct(p.discount_rate, 0)}</td>
                    <td className="py-2 text-right text-ink">{krw(p.avg_sales)}</td>
                    <td className="py-2 text-right text-ink-2">{krw(p.base_sales)}</td>
                    <td className={`py-2 text-right font-medium ${p.uplift == null ? "text-ink-2" : p.uplift >= 0 ? "text-good-text" : "text-critical"}`}>
                      {p.uplift == null ? "–" : `${p.uplift >= 0 ? "▲" : "▼"} ${Math.abs(p.uplift * 100).toFixed(1)}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-ink-2">명절 기획전은 명절 수요가 함께 반영되어 증가 폭이 크게 나옵니다.</p>
        </ChartCard>
      </div>

      {/* 카드 정산 */}
      <div id="card" className="mt-4 scroll-mt-4 grid gap-4 lg:grid-cols-2">
        <ChartCard title="카드사별 정산 현황" subtitle={`최근 30일 승인분 (${mmdd(addDays(d.asOf, -30))}~${mmdd(d.asOf)})`}>
          <table className="tabular w-full text-sm">
            <thead className="text-xs text-ink-2">
              <tr className="border-b border-hairline">
                <th className="py-2 text-left font-medium">카드사</th>
                <th className="py-2 text-right font-medium">승인액</th>
                <th className="py-2 text-left pl-4 font-medium">상태</th>
              </tr>
            </thead>
            <tbody>
              {d.cardStatus.map((c) => (
                <tr key={c.name} className="border-b border-hairline/60">
                  <td className="py-2 text-ink">{c.name}</td>
                  <td className="py-2 text-right text-ink">{krw(c.approved)}</td>
                  <td className="py-2 pl-4">
                    <span className="flex flex-wrap gap-x-3">
                      {c.issues > 0 ? <StatusBadge s="missing" n={c.issues} /> : <StatusBadge s="ok" n={c.settled} />}
                      {c.pending > 0 && <StatusBadge s="pending" n={c.pending} />}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ChartCard>
        <ChartCard title="정산 이상 내역" subtitle="입금 누락·지연·금액 차이 (전 기간) — 경리팀과 확인하세요">
          {d.cardIssues.length === 0 ? (
            <p className="text-sm text-ink-2">
              <span aria-hidden className="text-good-text">✓</span> 정산 이상 내역이 없습니다.
            </p>
          ) : (
            <ul className="divide-y divide-hairline">
              {d.cardIssues.map((i) => (
                <li key={i.approval_date + i.name} className="flex items-start gap-3 py-2.5">
                  <span className="w-20 shrink-0 pt-0.5">
                    <StatusBadge s={i.status as "missing" | "late" | "amount_mismatch"} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-ink">
                      {i.name} {mmdd(i.approval_date)} 승인분
                    </p>
                    <p className="text-xs text-ink-2">
                      {i.status === "missing" ? `입금 예정일 ${i.expected} 경과 · 정산 내역 없음` : `예정 ${i.expected} → 실제 ${i.deposit ?? "–"}`}
                    </p>
                  </div>
                  <p className="tabular shrink-0 text-sm font-medium text-ink">{krw(i.amount)}</p>
                </li>
              ))}
            </ul>
          )}
        </ChartCard>
      </div>

      <p className="mt-8 text-center text-xs text-ink-2">
        DEMO 데이터 · {STORE_NAME[store]} · POS 기준일 {d.asOf}
      </p>
    </>
  );
}

function Skeleton() {
  return (
    <div className="animate-pulse">
      <div className="h-10 w-64 rounded bg-hairline" />
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-24 rounded-2xl bg-hairline/60" />
        ))}
      </div>
      <div className="mt-4 h-80 rounded-2xl bg-hairline/60" />
      <p className="mt-3 text-center text-sm text-ink-2">지점 데이터를 불러오는 중…</p>
    </div>
  );
}
