import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

/* ------------------------------------------------------------------ 타입 */
export type Kpi = {
  as_of: string;
  total_balance: number;
  hq_main_balance: number;
  min_balance: number;
  mtd_sales: number;
  ly_mtd_sales: number;
  pm_mtd_sales: number;
  mtd_net_cashflow: number;
  pm_mtd_net_cashflow: number;
  forecast_min_balance: number;
  forecast_shortage_week: string | null;
  unclassified_count: number;
  high_alert_count: number;
};
export type Alert = {
  alert_type: string;
  severity: "high" | "medium" | "low";
  store_code: string | null;
  event_date: string;
  title: string;
  amount: number;
  detail: string;
};
export type PnlRow = {
  month: string;
  store_code: string;
  sales: number;
  customers: number;
  avg_ticket: number;
  cogs: number;
  gross_profit: number;
  payment_fees: number;
  labor: number;
  occupancy: number;
  utilities: number;
  other_opex: number;
  hq_common: number;
  operating_profit: number;
};
export type ForecastRow = {
  week_no: number;
  week_start: string;
  projected_inflow: number;
  projected_outflow: number;
  projected_net: number;
  projected_balance: number;
  alert_threshold: number;
};
export type WaterfallMonth = {
  month: string;
  opening: number;
  closing: number;
  steps: { key: string; label: string; value: number }[];
};
export type DashboardData = {
  kpi: Kpi;
  alerts: Alert[];
  balance: { date: string; total: number }[];
  forecast: ForecastRow[];
  pnl: PnlRow[];
  waterfall: WaterfallMonth[];
  costByCategory: { name: string; amount: number }[];
  topVendors: { name: string; category: string; amount: number }[];
  dailySales: { date: string; sales: number; ly: number | null; holiday: string | null }[];
};

/* ------------------------------------------------------------------ 조회 */
const PAGE = 1000; // PostgREST 기본 최대 행 수

/** 일시적인 DB 오류: 콜드 스타트 직후 시간 초과, 그 직후 같은 연결의 '트랜잭션 중단' */
const TRANSIENT = /statement timeout|current transaction is aborted|fetch failed|ECONNRESET/i;

/** 일시적 오류면 잠깐 쉬었다가 한 번 더 요청한다 (그래도 실패하면 그 결과를 그대로 돌려줌) */
export async function withRetry<R extends { error: { message: string } | null }>(run: () => PromiseLike<R>, tries = 2): Promise<R> {
  let res: R;
  try {
    res = await run();
  } catch (e) {
    if (tries > 1 && TRANSIENT.test(String(e))) {
      await new Promise((r) => setTimeout(r, 800));
      return withRetry(run, tries - 1);
    }
    throw e;
  }
  if (res.error && tries > 1 && TRANSIENT.test(res.error.message)) {
    await new Promise((r) => setTimeout(r, 800));
    return withRetry(run, tries - 1);
  }
  return res;
}

/** 페이지 단위 조회. 예상 페이지 수(hint)만큼 동시에 요청하고, 더 있으면 이어서 받는다. */
export async function fetchAll<T>(
  run: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  hint = 1,
): Promise<T[]> {
  const out: T[] = [];
  let page = 0;
  for (;;) {
    const batch = await Promise.all(
      Array.from({ length: hint }, (_, i) => withRetry(() => run((page + i) * PAGE, (page + i + 1) * PAGE - 1))),
    );
    for (const { data, error } of batch) {
      if (error) throw new Error(error.message);
      out.push(...(data ?? []));
      if (!data || data.length < PAGE) return out;
    }
    page += hint;
    hint = 1;
  }
}

const n = (v: unknown) => Number(v ?? 0);

/** 월간 현금흐름 → 워터폴 단계 (내부이체는 뷰에서 이미 제외) */
const STEP_DEFS: { key: string; label: string; match: (cat: string, grp: string) => boolean }[] = [
  { key: "revenue", label: "매출 입금", match: (_c, g) => g === "revenue" },
  { key: "cogs", label: "매입 대금", match: (_c, g) => g === "cogs" },
  { key: "labor", label: "인건비", match: (c) => ["payroll", "social_ins", "withholding"].includes(c) },
  { key: "occupancy", label: "임대·관리비", match: (c) => ["rent", "maintenance"].includes(c) },
  { key: "opex", label: "기타 운영비", match: (c, g) => (g === "opex" && c !== "equipment") || c === "interest" || c === "misc" },
  { key: "tax", label: "세금", match: (c) => ["vat", "corp_tax"].includes(c) },
  { key: "finance", label: "차입·설비", match: (c) => ["borrowing", "loan_principal", "equipment"].includes(c) },
  { key: "unclassified", label: "미분류", match: (_c, g) => g === "unclassified" },
];

export async function getDashboardData(supabase: SupabaseClient): Promise<DashboardData> {
  // 모든 조회를 동시에 보낸다 (기준일 필터는 받은 뒤 적용)
  const [kpiRes, accounts, alerts, allBal, forecast, pnl, cash, vendorAll, salesAll] = await Promise.all([
    withRetry(() => supabase.from("v_kpi_summary").select("*").single()),
    withRetry(() => supabase.from("bank_accounts").select("opening_balance")),
    fetchAll<Alert>((f, t) => supabase.from("v_alerts").select("*").order("event_date", { ascending: false }).range(f, t)),
    fetchAll<{ balance_date: string; closing_balance: number }>((f, t) =>
      supabase
        .from("v_daily_balance")
        .select("balance_date,closing_balance")
        .order("balance_date")
        .order("account_id")
        .range(f, t),
      7, // 9계좌 × 약 715일
    ),
    fetchAll<ForecastRow>((f, t) => supabase.from("v_cash_forecast_weekly").select("*").order("week_no").range(f, t)),
    fetchAll<PnlRow>((f, t) => supabase.from("v_monthly_pnl_store").select("*").order("month").order("store_code").range(f, t)),
    fetchAll<{ month: string; category_code: string; category_grp: string; net: number }>((f, t) =>
      supabase
        .from("v_monthly_cashflow")
        .select("month,category_code,category_grp,net")
        .order("month")
        .order("store_code")
        .order("category_code")
        .range(f, t),
      3,
    ),
    fetchAll<{ month: string; vendor_name: string; category_name: string; total_amount: number }>((f, t) =>
      supabase
        .from("v_monthly_vendor_cost")
        .select("month,vendor_name,category_name,total_amount")
        .order("month")
        .order("store_code")
        .order("vendor_id")
        .range(f, t),
      2,
    ),
    fetchAll<{ sales_date: string; total_sales: number; ly_total_sales: number | null; holiday_name: string | null }>((f, t) =>
      supabase
        .from("v_daily_sales")
        .select("sales_date,total_sales,ly_total_sales,holiday_name")
        .order("sales_date")
        .order("store_code")
        .range(f, t),
      3,
    ),
  ]);
  if (kpiRes.error) throw new Error(kpiRes.error.message);
  const kpi = kpiRes.data as Kpi;
  const asOf = kpi.as_of;
  const since = new Date(asOf);
  since.setFullYear(since.getFullYear() - 1);
  const sinceStr = since.toISOString().slice(0, 10);
  const yearStart = `${asOf.slice(0, 4)}-01-01`;
  const vendor = vendorAll.filter((r) => r.month >= yearStart);
  const sales = salesAll.filter((r) => r.sales_date >= sinceStr);

  // 잔액: 계좌 합산 → 전사 일말 잔액 (차트는 최근 1년)
  const dayTotal = new Map<string, number>();
  for (const r of allBal) dayTotal.set(r.balance_date, (dayTotal.get(r.balance_date) ?? 0) + n(r.closing_balance));
  const balance = [...dayTotal].filter(([date]) => date >= sinceStr).map(([date, total]) => ({ date, total }));

  // 워터폴: 월별 단계 합계 + 기초/기말 (전사 잔액 기준, 최근 12개 완료월)
  const firstDay = allBal[0]?.balance_date;
  const openingAll = (accounts.data ?? []).reduce((s, r) => s + n(r.opening_balance), 0);

  const byMonth = new Map<string, Map<string, number>>();
  for (const r of cash) {
    const def = STEP_DEFS.find((d) => d.match(r.category_code, r.category_grp));
    const key = def?.key ?? "opex";
    const m = byMonth.get(r.month) ?? new Map<string, number>();
    m.set(key, (m.get(key) ?? 0) + n(r.net));
    byMonth.set(r.month, m);
  }
  const curMonth = asOf.slice(0, 7) + "-01";
  const waterfall: WaterfallMonth[] = [...byMonth.keys()]
    .filter((m) => m < curMonth)
    .sort()
    .slice(-12)
    .map((month) => {
      const d = new Date(month + "T00:00:00Z");
      const prevEnd = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 0)).toISOString().slice(0, 10);
      const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
      const opening = firstDay && prevEnd < firstDay ? openingAll : n(dayTotal.get(prevEnd));
      const m = byMonth.get(month)!;
      return {
        month,
        opening,
        closing: n(dayTotal.get(end)),
        steps: STEP_DEFS.map((s) => ({ key: s.key, label: s.label, value: Math.round(m.get(s.key) ?? 0) })).filter(
          (s) => s.value !== 0 || ["revenue", "cogs", "labor"].includes(s.key),
        ),
      };
    });

  // 원가: 올해 누적 부류별 · 매입처 상위
  const catMap = new Map<string, number>();
  const venMap = new Map<string, { category: string; amount: number }>();
  for (const r of vendor) {
    catMap.set(r.category_name, (catMap.get(r.category_name) ?? 0) + n(r.total_amount));
    const v = venMap.get(r.vendor_name) ?? { category: r.category_name, amount: 0 };
    v.amount += n(r.total_amount);
    venMap.set(r.vendor_name, v);
  }
  const costByCategory = [...catMap].map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount);
  const topVendors = [...venMap]
    .map(([name, v]) => ({ name, ...v }))
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 8);

  // 일매출: 지점 합산
  const dsMap = new Map<string, { sales: number; ly: number | null; holiday: string | null }>();
  for (const r of sales) {
    const cur = dsMap.get(r.sales_date) ?? { sales: 0, ly: 0 as number | null, holiday: r.holiday_name };
    cur.sales += n(r.total_sales);
    cur.ly = r.ly_total_sales == null || cur.ly == null ? null : cur.ly + n(r.ly_total_sales);
    dsMap.set(r.sales_date, cur);
  }
  const dailySales = [...dsMap].map(([date, v]) => ({ date, ...v }));

  return {
    kpi,
    alerts,
    balance,
    forecast: forecast.map((f) => ({ ...f, projected_balance: n(f.projected_balance) })),
    pnl: pnl.map((p) => ({
      ...p,
      sales: n(p.sales),
      cogs: n(p.cogs),
      operating_profit: n(p.operating_profit),
      gross_profit: n(p.gross_profit),
    })),
    waterfall,
    costByCategory,
    topVendors,
    dailySales,
  };
}
