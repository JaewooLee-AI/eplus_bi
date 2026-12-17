import type { Metadata } from "next";
import { io } from "next/cache";
import { Suspense } from "react";
import { getViewer } from "@/lib/viewer";
import { getFinanceData } from "@/lib/finance-data";
import { krw, mmdd, pct, signedPct, ym } from "@/lib/format";
import { STORE_NAME } from "@/lib/stores";
import { ChartCard, StatTile } from "@/components/ui/Card";
import { NoAccess, TopBar } from "@/components/ui/TopBar";
import { IconCalendar, IconCashflow, IconFinance, IconShieldAlert } from "@/components/ui/Icons";
import { UnclassifiedQueue } from "@/components/finance/UnclassifiedQueue";
import { TxSearch } from "@/components/finance/TxSearch";
import { CardFeeChart, PaymentScheduleChart, ReceiptDiffCharts, TransferSankey, type FeeRateRow, type PaymentDay } from "@/components/finance/FinanceCharts";
import { CardExceptionList, CardStatusMatrix, FixedCostMatrix, PaymentList } from "@/components/finance/FinanceTables";

export const metadata: Metadata = { title: "경리 업무 · E플러스마트 BI" };

export default function FinancePage() {
  return (
    <main className="mx-auto max-w-7xl px-4 pt-4 pb-16 sm:px-6">
      <Suspense fallback={<Skeleton />}>
        <Finance />
      </Suspense>
    </main>
  );
}

const addMonths = (m: string, k: number) => {
  const d = new Date(m + "T00:00:00Z");
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + k, 1)).toISOString().slice(0, 10);
};
const addDays = (d: string, k: number) => {
  const x = new Date(d + "T00:00:00Z");
  x.setUTCDate(x.getUTCDate() + k);
  return x.toISOString().slice(0, 10);
};

async function Finance() {
  await io(); // 요청 시점 렌더링
  const { supabase, user, profile, canViewFinance } = await getViewer();
  if (!canViewFinance || !profile) {
    return (
      <>
        <TopBar active="/finance" name={profile?.display_name ?? user.email ?? ""} role={profile?.role} asOf={null} showNav={false} />
        <NoAccess title="경리 업무 화면" role={profile?.role} />
      </>
    );
  }

  let d;
  try {
    d = await getFinanceData(supabase);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return (
      <>
        <TopBar active="/finance" name={profile.display_name} role={profile.role} asOf={null} />
        <section className="demo-card mt-6 rounded-2xl border border-hairline p-6">
          <h1 className="text-lg font-bold text-ink">경리 화면 데이터를 불러오지 못했습니다</h1>
          <p className="mt-2 text-sm text-ink-2">
            {msg.includes("does not exist") || msg.includes("schema cache")
              ? "경리용 집계 뷰가 아직 없습니다. supabase/migrations/20261216000004_finance_views.sql 을 SQL Editor 에서 실행하세요."
              : msg}
          </p>
        </section>
      </>
    );
  }

  const curMonth = d.asOf.slice(0, 7) + "-01";
  const since3 = addMonths(curMonth, -3); // 최근 3개 완료월

  /* --- 카드: 지점 × 카드사 수수료율 (최근 3개 완료월) */
  const feeMap = new Map<string, FeeRateRow & { fee: number }>();
  for (const r of d.cardFee) {
    if (r.month < since3 || r.month >= curMonth) continue;
    const k = r.store_code + r.card_company;
    const cur = feeMap.get(k) ?? {
      store_code: r.store_code,
      card_company_name: r.card_company_name,
      actual_rate: null,
      contract_rate: r.contract_rate,
      settled_sales: 0,
      fee_excess: 0,
      fee: 0,
    };
    cur.settled_sales += r.settled_sales;
    cur.fee += r.fee_amount;
    cur.fee_excess += r.fee_excess;
    cur.contract_rate = r.contract_rate; // 월 순 정렬 → 마지막 = 최신 계약
    feeMap.set(k, cur);
  }
  const feeRates: FeeRateRow[] = [...feeMap.values()].map(({ fee, ...r }) => ({
    ...r,
    actual_rate: r.settled_sales ? fee / r.settled_sales : null,
  }));
  const cardIssueCount =
    d.cardExceptions.length + new Set(d.cardFee.filter((r) => r.n_fee_mismatch > 0).map((r) => r.store_code + r.card_company)).size;
  const pendingCount = d.cardFee.reduce((s, r) => s + r.n_pending, 0);

  /* --- 입금 대사: 최근 26주 */
  const weeks = [...new Set(d.receipts.map((r) => r.week_start))].sort();
  const recentWeeks = new Set(weeks.slice(-26));
  const receipts = d.receipts
    .filter((r) => recentWeeks.has(r.week_start))
    .map((r) => ({
      store_code: r.store_code,
      channel: r.channel,
      week_start: r.week_start,
      expected: r.expected_amount,
      actual: r.actual_amount,
      diff: r.diff,
      rate: r.diff_rate,
    }));
  const receiptFlags = receipts.filter((r) => Math.abs(r.rate ?? 0) > 0.05);

  /* --- 지급 일정: 향후 30일 */
  const until = addDays(d.asOf, 30);
  const pays = d.payments.filter((p) => p.pay_date <= until);
  const dayMap = new Map<string, PaymentDay>();
  for (const p of pays) {
    const cur = dayMap.get(p.pay_date) ?? { date: p.pay_date, vendor: 0, fixed: 0, payroll: 0 };
    cur[p.kind] += p.amount;
    dayMap.set(p.pay_date, cur);
  }
  const payDays = [...dayMap.values()].sort((a, b) => a.date.localeCompare(b.date));
  const payTotal = pays.reduce((s, p) => s + p.amount, 0);
  const payConfirmed = pays.filter((p) => !p.is_estimate).reduce((s, p) => s + p.amount, 0);
  const peak = payDays.reduce<PaymentDay | null>(
    (m, x) => (!m || x.vendor + x.fixed + x.payroll > m.vendor + m.fixed + m.payroll ? x : m),
    null,
  );

  /* --- 고정비: 최근 12개월 */
  const fcMonths = Array.from({ length: 12 }, (_, i) => addMonths(curMonth, i - 11));
  const fcAbnormal = d.fixedCosts.filter((r) => r.is_abnormal && fcMonths.includes(r.month));

  /* --- 미분류 */
  const unTx = d.unclassified.reduce((s, g) => s + g.tx_count, 0);
  const unAmt = d.unclassified.reduce((s, g) => s + g.total_in + g.total_out, 0);

  return (
    <>
      <TopBar active="/finance" name={profile.display_name} role={profile.role} asOf={d.asOf} />
      <h1 className="sr-only">경리 업무</h1>

      {/* 오늘 할 일 요약 */}
      <section className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <a href="#queue" className="block">
          <StatTile
            accent="amber"
            icon={<IconFinance className="size-4" />}
            label="미분류 통장 거래"
            value={`${unTx.toLocaleString("ko-KR")}건`}
            note={`거래처 ${d.unclassified.length}곳 · 금액 ${krw(unAmt)}`}
          />
        </a>
        <a href="#card" className="block">
          <StatTile
            accent="rose"
            icon={<IconShieldAlert className="size-4" />}
            label="카드 정산 예외"
            value={`${cardIssueCount}건`}
            note={`누락·지연·금액·수수료 차이 · 입금 대기 ${pendingCount}건`}
          />
        </a>
        <a href="#receipt" className="block">
          <StatTile
            accent="violet"
            icon={<IconCashflow className="size-4" />}
            label="현금·지역화폐·배달 입금 차이"
            value={`${receiptFlags.length}주`}
            note="최근 26주 중 허용 ±5% 초과 (지점·수단별)"
          />
        </a>
        <a href="#payments" className="block">
          <StatTile
            accent="indigo"
            icon={<IconCalendar className="size-4" />}
            label="향후 30일 지급 예정"
            value={krw(payTotal)}
            note={`확정(매입 대금) ${krw(payConfirmed)}${peak ? ` · 최대 ${mmdd(peak.date)} ${krw(peak.vendor + peak.fixed + peak.payroll)}` : ""}`}
          />
        </a>
      </section>

      {/* 1. 미분류 큐 */}
      <section id="queue" className="demo-card mt-5 scroll-mt-20 rounded-2xl border border-hairline/90 p-5 sm:p-6">
        <header className="mb-4 flex items-start gap-2.5">
          <span aria-hidden className="mt-1.5 h-4 w-1.5 shrink-0 rounded-full bg-gradient-to-b from-amber-500 to-orange-500" />
          <div>
            <h2 className="text-[16px] font-bold tracking-tight text-ink">미분류 거래 분류</h2>
            <p className="mt-0.5 text-xs leading-relaxed text-ink-2">
              자동 분류 규칙에 걸리지 않은 통장 거래입니다. 같은 거래처는 한 번에 분류하고, “규칙으로 저장”을 켜 두면 다음 ETL부터 자동 분류됩니다.
            </p>
          </div>
        </header>
        <UnclassifiedQueue groups={d.unclassified} categories={d.categories} vendors={d.vendors} />
      </section>

      {/* 1-2. 거래 검색·개별 재분류 */}
      <section id="search" className="demo-card mt-4 scroll-mt-20 rounded-2xl border border-hairline/90 p-5 sm:p-6">
        <header className="mb-4 flex items-start gap-2.5">
          <span aria-hidden className="mt-1.5 h-4 w-1.5 shrink-0 rounded-full bg-gradient-to-b from-indigo-500 to-cyan-500" />
          <div>
            <h2 className="text-[16px] font-bold tracking-tight text-ink">거래 검색 · 개별 재분류</h2>
            <p className="mt-0.5 text-xs leading-relaxed text-ink-2">
              이미 분류된 거래도 한 건씩 고칠 수 있습니다. 직접 고친 분류(수동)는 ETL을 다시 돌려도 유지됩니다. 내부이체로 매칭된 거래는 잠겨 있습니다.
            </p>
          </div>
        </header>
        <TxSearch categories={d.categories} vendors={d.vendors} asOf={d.asOf} />
      </section>

      {/* 2. 카드 대사 */}
      <div id="card" className="mt-4 grid scroll-mt-20 gap-4 lg:grid-cols-2">
        <ChartCard
          accent="rose"
          title="카드 승인 ↔ 정산 대사"
          subtitle={`${ym(since3)}~${ym(d.asOf)} 승인분 · 카드사 정산내역 기준 · 입금 대기 = 입금 예정일 전`}
        >
          <CardStatusMatrix rows={d.cardFee} since={since3} />
          <h3 className="mt-5 mb-2 text-sm font-bold text-ink">처리할 예외</h3>
          <CardExceptionList exceptions={d.cardExceptions} feeRows={d.cardFee} />
        </ChartCard>
        <ChartCard
          accent="violet"
          title="카드사별 수수료율"
          subtitle={`최근 3개 완료월(${ym(since3)}~${ym(addMonths(curMonth, -1))}) 실제 공제율 vs 계약 수수료율`}
          table={{
            columns: ["지점 · 카드사", "정산 매출", "실제", "계약", "초과 공제"],
            rows: feeRates
              .sort((a, b) => a.store_code.localeCompare(b.store_code) || (b.actual_rate ?? 0) - (a.actual_rate ?? 0))
              .map((r) => [
                `${STORE_NAME[r.store_code]} ${r.card_company_name}`,
                krw(r.settled_sales),
                pct(r.actual_rate, 2),
                pct(r.contract_rate, 2),
                r.fee_excess > 0 ? krw(r.fee_excess) : "–",
              ]),
          }}
        >
          <CardFeeChart rows={feeRates} period={`${ym(since3)}~${ym(addMonths(curMonth, -1))}`} />
        </ChartCard>
      </div>

      {/* 3. POS vs 통장 입금 */}
      <div id="receipt" className="mt-4 scroll-mt-20">
        <ChartCard
          accent="cyan"
          title="POS 매출 ↔ 통장 입금 차이"
          subtitle="최근 26주 · 현금·지역화폐는 다음 영업일, 배달앱은 다음 주 수요일 입금 기준 예상액과 비교"
          table={{
            columns: ["주 시작", "지점", "수단", "예상", "실입금", "차이율"],
            rows: receiptFlags
              .sort((a, b) => b.week_start.localeCompare(a.week_start))
              .map((r) => [
                r.week_start,
                STORE_NAME[r.store_code],
                { cash: "현금", local_currency: "지역화폐", delivery: "배달앱" }[r.channel] ?? r.channel,
                krw(r.expected),
                krw(r.actual),
                signedPct(r.rate),
              ]),
          }}
        >
          <ReceiptDiffCharts rows={receipts} />
        </ChartCard>
      </div>

      {/* 4. 지급 일정 */}
      <div id="payments" className="mt-4 grid scroll-mt-20 gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <ChartCard
          accent="indigo"
          title="향후 30일 지급 일정"
          subtitle={`${mmdd(addDays(d.asOf, 1))}~${mmdd(until)} · 매입 대금은 발행된 계산서 기준 확정, 고정비·급여는 최근 실적 기준 예상`}
        >
          <PaymentScheduleChart days={payDays} />
        </ChartCard>
        <ChartCard accent="emerald" title="지급 예정 목록" subtitle={`${pays.length}건 · 합계 ${krw(payTotal)}`}>
          <PaymentList rows={pays} />
        </ChartCard>
      </div>

      {/* 5. 고정비 */}
      <div className="mt-4">
        <ChartCard
          accent="amber"
          title="고정비 월별 지급 점검"
          subtitle={`최근 12개월 실제 출금액 · ▲ = 전년 동월 대비 1.5배 초과 (${fcAbnormal.length}건) · 셀에 마우스를 올리면 전년 대비 비율`}
        >
          <FixedCostMatrix rows={d.fixedCosts.filter((r) => fcMonths.includes(r.month))} months={fcMonths} />
        </ChartCard>
      </div>

      {/* 6. 내부이체 */}
      <div className="mt-4">
        <ChartCard
          accent="violet"
          title="지점 간 내부이체 흐름"
          subtitle="매출 계좌 → 본사 통합자금(화·금 16시 집금), 본사 → 지점 매입결제 계좌(전일 17시 지원)"
          table={{
            columns: ["월", "출금 계좌", "입금 계좌", "횟수", "금액"],
            rows: d.transfers
              .sort((a, b) => b.month.localeCompare(a.month) || b.amount - a.amount)
              .slice(0, 60)
              .map((r) => [ym(r.month), r.from_alias, r.to_alias, r.times, krw(r.amount)]),
          }}
        >
          <TransferSankey rows={d.transfers} />
        </ChartCard>
      </div>

      <p className="mt-8 text-center text-xs text-ink-2">DEMO 데이터 · 모든 상호·계좌·인명은 가상입니다 · 기준일 {d.asOf}</p>
    </>
  );
}

function Skeleton() {
  return (
    <div className="animate-pulse">
      <div className="h-14 rounded-2xl bg-surface/80 ring-1 ring-hairline" />
      <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-28 rounded-2xl bg-surface/80 ring-1 ring-hairline" />
        ))}
      </div>
      <div className="mt-4 h-96 rounded-2xl bg-surface/80 ring-1 ring-hairline" />
      <p className="mt-4 text-center text-sm text-ink-2">경리 데이터를 불러오는 중…</p>
    </div>
  );
}
