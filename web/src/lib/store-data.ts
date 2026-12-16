import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * 점장 화면 데이터 — 본인 지점의 POS 매출·행사·카드 정산만 사용한다.
 * (통장·매입·손익 테이블은 조회하지 않음. 점장 계정은 RLS 로도 막혀 있음)
 */
export type DailyRow = {
  date: string;
  sales: number;
  customers: number;
  ly: number | null;
  holiday: string | null;
  card: number;
  cash: number;
  local: number;
  delivery: number;
};
export type CategoryMtd = { code: string; name: string; sales: number; ly: number; discount: number };
export type PromoRow = {
  name: string;
  start: string;
  end: string;
  discount_rate: number;
  days: number;
  avg_sales: number;
  base_sales: number | null;
  uplift: number | null;
};
export type CardCompanyStatus = {
  name: string;
  approved: number;
  settled: number;
  pending: number;
  issues: number;
};
export type CardIssue = { approval_date: string; name: string; amount: number; status: string; expected: string; deposit: string | null };

export type StoreData = {
  store: string;
  asOf: string;
  daily: DailyRow[]; // 전 기간 (지점 1곳 ≈ 715일)
  categories: CategoryMtd[];
  promos: PromoRow[];
  cardStatus: CardCompanyStatus[];
  cardIssues: CardIssue[];
  cardPending: number;
};

const n = (v: unknown) => Number(v ?? 0);
const addDays = (d: string, k: number) => {
  const x = new Date(d + "T00:00:00Z");
  x.setUTCDate(x.getUTCDate() + k);
  return x.toISOString().slice(0, 10);
};

export async function getStoreData(sb: SupabaseClient, store: string): Promise<StoreData> {
  // 기준일 = 이 지점 POS 마지막 영업일
  const last = await sb
    .from("pos_daily_payment")
    .select("sales_date")
    .eq("store_code", store)
    .order("sales_date", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (last.error) throw new Error(last.error.message);
  if (!last.data) throw new Error("이 지점의 POS 데이터를 볼 수 있는 권한이 없습니다.");
  const asOf = String(last.data.sales_date);
  const monthStart = asOf.slice(0, 8) + "01";
  const lyStart = addDays(monthStart, -364);
  const lyEnd = addDays(asOf, -364);
  const cardSince = addDays(asOf, -30);

  const [daily, cats, catCur, catLy, promos, cardRecent, cardIssues] = await Promise.all([
    sb.from("v_daily_sales").select("*").eq("store_code", store).order("sales_date").limit(1000),
    sb.from("pos_categories").select("code, name").order("sort_order"),
    sb.from("pos_daily_category").select("category_code, net_sales, discount_amount").eq("store_code", store).gte("sales_date", monthStart).lte("sales_date", asOf),
    sb.from("pos_daily_category").select("category_code, net_sales").eq("store_code", store).gte("sales_date", lyStart).lte("sales_date", lyEnd),
    sb.from("promotions").select("name, start_date, end_date, discount_rate").eq("store_code", store).order("start_date", { ascending: false }),
    sb
      .from("v_card_reconciliation")
      .select("card_company_name, net_amount, status")
      .eq("store_code", store)
      .gte("approval_date", cardSince)
      .limit(1000),
    sb
      .from("v_card_reconciliation")
      .select("approval_date, card_company_name, net_amount, status, expected_deposit_date, deposit_date")
      .eq("store_code", store)
      .in("status", ["missing", "late", "amount_mismatch"])
      .order("approval_date", { ascending: false }),
  ]);
  for (const r of [daily, cats, catCur, catLy, promos, cardRecent, cardIssues]) {
    if (r.error) throw new Error(r.error.message);
  }

  const dailyRows: DailyRow[] = (daily.data ?? []).map((r) => ({
    date: String(r.sales_date),
    sales: n(r.total_sales),
    customers: n(r.customer_count),
    ly: r.ly_total_sales == null ? null : n(r.ly_total_sales),
    holiday: r.holiday_name ?? null,
    card: n(r.card_sales),
    cash: n(r.cash_sales),
    local: n(r.local_currency_sales),
    delivery: n(r.delivery_sales),
  }));

  // 대분류 이번 달 누적 vs 전년 같은 기간(364일 전, 같은 요일 정렬)
  const sumBy = (rows: { category_code: string; net_sales: number }[] | null) => {
    const m = new Map<string, number>();
    for (const r of rows ?? []) m.set(r.category_code, (m.get(r.category_code) ?? 0) + n(r.net_sales));
    return m;
  };
  const cur = sumBy(catCur.data);
  const ly = sumBy(catLy.data);
  const disc = new Map<string, number>();
  for (const r of catCur.data ?? []) disc.set(r.category_code, (disc.get(r.category_code) ?? 0) + n(r.discount_amount));
  const categories: CategoryMtd[] = (cats.data ?? []).map((c) => ({
    code: c.code,
    name: c.name,
    sales: cur.get(c.code) ?? 0,
    ly: ly.get(c.code) ?? 0,
    discount: disc.get(c.code) ?? 0,
  }));

  // 행사 효과: 행사 기간 일평균 vs 직전 28일 중 같은 요일(다른 행사·휴무 제외) 일평균
  const byDate = new Map(dailyRows.map((d) => [d.date, d]));
  const promoDays = new Set<string>();
  for (const p of promos.data ?? []) {
    for (let d = String(p.start_date); d <= String(p.end_date); d = addDays(d, 1)) promoDays.add(d);
  }
  const avg = (dates: string[]) => {
    const v = dates.map((d) => byDate.get(d)?.sales).filter((x): x is number => x != null && x > 0);
    return v.length ? { mean: v.reduce((s, x) => s + x, 0) / v.length, n: v.length } : null;
  };
  const promoRows: PromoRow[] = (promos.data ?? [])
    .filter((p) => String(p.start_date) <= asOf)
    .map((p) => {
      const s = String(p.start_date);
      const e = String(p.end_date) > asOf ? asOf : String(p.end_date);
      const during: string[] = [];
      for (let d = s; d <= e; d = addDays(d, 1)) during.push(d);
      // 비교 기준: 시작 전 28일 중 행사 기간과 같은 요일만 (주말 행사를 평일과 비교하지 않도록)
      const wds = new Set(during.map((d) => new Date(d + "T00:00:00Z").getUTCDay()));
      const base: string[] = [];
      for (let k = 1; k <= 28; k++) {
        const d = addDays(s, -k);
        if (!promoDays.has(d) && wds.has(new Date(d + "T00:00:00Z").getUTCDay())) base.push(d);
      }
      const a = avg(during);
      const b = avg(base);
      return {
        name: String(p.name),
        start: s,
        end: String(p.end_date),
        discount_rate: n(p.discount_rate),
        days: a?.n ?? 0,
        avg_sales: a?.mean ?? 0,
        base_sales: b && b.n >= 3 ? b.mean : null,
        uplift: a && b && b.n >= 3 ? a.mean / b.mean - 1 : null,
      };
    });

  // 카드: 최근 30일 승인분 카드사별 상태
  const cs = new Map<string, CardCompanyStatus>();
  let pending = 0;
  for (const r of cardRecent.data ?? []) {
    const k = String(r.card_company_name);
    const c = cs.get(k) ?? { name: k, approved: 0, settled: 0, pending: 0, issues: 0 };
    c.approved += n(r.net_amount);
    if (r.status === "pending") {
      c.pending += 1;
      pending += 1;
    } else if (["missing", "late", "amount_mismatch"].includes(r.status)) c.issues += 1;
    else c.settled += 1;
    cs.set(k, c);
  }

  return {
    store,
    asOf,
    daily: dailyRows,
    categories,
    promos: promoRows,
    cardStatus: [...cs.values()].sort((a, b) => b.approved - a.approved),
    cardIssues: (cardIssues.data ?? []).map((r) => ({
      approval_date: String(r.approval_date),
      name: String(r.card_company_name),
      amount: n(r.net_amount),
      status: String(r.status),
      expected: String(r.expected_deposit_date),
      deposit: r.deposit_date ?? null,
    })),
    cardPending: pending,
  };
}
