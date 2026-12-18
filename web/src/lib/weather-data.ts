import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * 날씨 분석 데이터 — 기상청 ASOS 실제 관측(weather_daily) × POS 매출.
 *
 * "평소 대비" 지수: 그 날 매출 ÷ 앞뒤 4주 같은 요일 매출의 중앙값.
 *  → 요일·계절 효과를 걷어내고 날씨만의 차이를 본다.
 *  공휴일과 설·추석 직전 10일(명절 특수)은 비교에서 뺀다.
 */
export const WEATHER_STATION = 108; // 서울 (남양주·광주에 ASOS 관측소 없음)

export type Weather = {
  date: string;
  tavg: number;
  tmin: number;
  tmax: number;
  rain: number;
  snow: number;
};
export type DayRow = {
  date: string;
  sales: number;
  customers: number;
  delivery: number;
  idx: number | null; // 평소 대비 매출 지수 (1 = 평소)
  custIdx: number | null;
  w: Weather | null;
  holiday: string | null;
};
export type Bucket = {
  key: string;
  label: string;
  days: number;
  sales: number | null; // 평소 대비 % (−0.05 = −5%)
  customers: number | null;
  deliveryShare: number | null;
};
export type CatSensitivity = { code: string; name: string; rain: number | null; cold: number | null; hot: number | null; snow: number | null };

export type WeatherData = {
  scope: string; // 'ALL' | 지점 코드
  asOf: string;
  from: string;
  days: DayRow[]; // 분석 기간 전체 (오래된 → 최신)
  rain: Bucket[];
  temp: Bucket[];
  snow: Bucket;
  cats: CatSensitivity[];
  stationName: string;
  weatherAsOf: string | null;
};

const n = (v: unknown) => Number(v ?? 0);
const addDays = (d: string, k: number) => {
  const x = new Date(d + "T00:00:00Z");
  x.setUTCDate(x.getUTCDate() + k);
  return x.toISOString().slice(0, 10);
};
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** PostgREST 기본 1,000행 제한을 넘는 조회를 1,000행씩 병렬로 */
async function fetchAll<T>(
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null; count?: number | null }>,
  total: number,
): Promise<T[]> {
  const pages = Math.max(1, Math.ceil(total / 1000));
  const res = await Promise.all(Array.from({ length: pages }, (_, i) => build(i * 1000, i * 1000 + 999)));
  const out: T[] = [];
  for (const r of res) {
    if (r.error) throw new Error(r.error.message);
    out.push(...(r.data ?? []));
  }
  return out;
}

/** 날짜별 값 → 평소 대비 지수 (앞뒤 4주 같은 요일 중앙값, 제외일은 기준에서도 뺌) */
function indexOf(values: Map<string, number>, excluded: Set<string>): Map<string, number> {
  const out = new Map<string, number>();
  for (const [d, v] of values) {
    if (excluded.has(d) || !v) continue;
    const ref: number[] = [];
    for (const k of [-4, -3, -2, -1, 1, 2, 3, 4]) {
      const dd = addDays(d, k * 7);
      const x = values.get(dd);
      if (x && !excluded.has(dd)) ref.push(x);
    }
    if (ref.length < 4) continue;
    const m = median(ref);
    if (m) out.set(d, v / m);
  }
  return out;
}

export async function getWeatherData(sb: SupabaseClient, scope: string, monthsBack = 24): Promise<WeatherData> {
  const storeFilter = scope === "ALL" ? null : scope;

  // 기준일 = POS 마지막 영업일
  let lastQ = sb.from("pos_daily_payment").select("sales_date").order("sales_date", { ascending: false }).limit(1);
  if (storeFilter) lastQ = lastQ.eq("store_code", storeFilter);
  const last = await lastQ.maybeSingle();
  if (last.error) throw new Error(last.error.message);
  if (!last.data) throw new Error("POS 매출 데이터를 볼 수 있는 권한이 없습니다.");
  const asOf = String(last.data.sales_date);
  const from = addDays(asOf, -Math.round(monthsBack * 30.44));
  const qFrom = addDays(from, -35); // 지수 기준(앞 4주)용 여유

  const nStores = storeFilter ? 1 : 3;
  const spanDays = Math.round((Date.parse(asOf) - Date.parse(qFrom)) / 86400000) + 1;

  const [wx, hol, cats, pay, cat] = await Promise.all([
    sb
      .from("weather_daily")
      .select("obs_date, station_name, temp_avg, temp_min, temp_max, precip_mm, snow_cm")
      .eq("station_id", WEATHER_STATION)
      .gte("obs_date", qFrom)
      .order("obs_date")
      .limit(1000),
    sb.from("holidays").select("holiday_date, name"),
    sb.from("pos_categories").select("code, name").order("sort_order"),
    fetchAll<{ store_code: string; sales_date: string; total_sales: number; customer_count: number; delivery_sales: number }>((a, b) => {
      let q = sb
        .from("pos_daily_payment")
        .select("store_code, sales_date, total_sales, customer_count, delivery_sales")
        .gte("sales_date", qFrom)
        .lte("sales_date", asOf)
        .order("sales_date")
        .order("store_code")
        .range(a, b);
      if (storeFilter) q = q.eq("store_code", storeFilter);
      return q;
    }, spanDays * nStores),
    fetchAll<{ store_code: string; sales_date: string; category_code: string; net_sales: number }>((a, b) => {
      let q = sb
        .from("pos_daily_category")
        .select("store_code, sales_date, category_code, net_sales")
        .gte("sales_date", qFrom)
        .lte("sales_date", asOf)
        .order("sales_date")
        .order("store_code")
        .order("category_code")
        .range(a, b);
      if (storeFilter) q = q.eq("store_code", storeFilter);
      return q;
    }, spanDays * nStores * 6),
  ]);
  for (const r of [wx, hol, cats]) if (r.error) throw new Error(r.error.message);

  /* --- 날씨 */
  const weather = new Map<string, Weather>();
  let stationName = "서울";
  for (const r of wx.data ?? []) {
    stationName = String(r.station_name || stationName);
    weather.set(String(r.obs_date), {
      date: String(r.obs_date),
      tavg: n(r.temp_avg),
      tmin: n(r.temp_min),
      tmax: n(r.temp_max),
      rain: n(r.precip_mm),
      snow: n(r.snow_cm),
    });
  }
  const weatherAsOf = wx.data?.length ? String(wx.data[wx.data.length - 1].obs_date) : null;

  /* --- 제외일: 공휴일 + 설·추석 직전 10일 */
  const holidayName = new Map<string, string>();
  const excluded = new Set<string>();
  for (const h of hol.data ?? []) {
    const d = String(h.holiday_date);
    holidayName.set(d, String(h.name));
    excluded.add(d);
    if (/설|추석/.test(String(h.name))) for (let k = 1; k <= 10; k++) excluded.add(addDays(d, -k));
  }

  /* --- 일별 합계 (지점 합산) */
  const sales = new Map<string, number>();
  const cust = new Map<string, number>();
  const dlv = new Map<string, number>();
  for (const r of pay) {
    const d = String(r.sales_date);
    sales.set(d, (sales.get(d) ?? 0) + n(r.total_sales));
    cust.set(d, (cust.get(d) ?? 0) + n(r.customer_count));
    dlv.set(d, (dlv.get(d) ?? 0) + n(r.delivery_sales));
  }
  const sIdx = indexOf(sales, excluded);
  const cIdx = indexOf(cust, excluded);

  const days: DayRow[] = [...sales.keys()]
    .filter((d) => d >= from)
    .sort()
    .map((d) => ({
      date: d,
      sales: sales.get(d)!,
      customers: cust.get(d) ?? 0,
      delivery: dlv.get(d) ?? 0,
      idx: sIdx.get(d) ?? null,
      custIdx: cIdx.get(d) ?? null,
      w: weather.get(d) ?? null,
      holiday: holidayName.get(d) ?? null,
    }));

  /* --- 구간별 평균 */
  const bucket = (key: string, label: string, pred: (w: Weather) => boolean): Bucket => {
    const rows = days.filter((r) => r.w && r.idx != null && pred(r.w));
    const s = mean(rows.map((r) => r.idx!));
    const c = mean(rows.filter((r) => r.custIdx != null).map((r) => r.custIdx!));
    const share = mean(rows.map((r) => (r.sales ? r.delivery / r.sales : 0)));
    return { key, label, days: rows.length, sales: s == null ? null : s - 1, customers: c == null ? null : c - 1, deliveryShare: share };
  };
  const rain = [
    bucket("none", "비 없음", (w) => w.rain < 0.1),
    bucket("light", "약한 비 (5mm 미만)", (w) => w.rain >= 0.1 && w.rain < 5),
    bucket("rain", "비 (5~30mm)", (w) => w.rain >= 5 && w.rain < 30),
    bucket("heavy", "많은 비 (30mm 이상)", (w) => w.rain >= 30),
  ];
  const dry = (w: Weather) => w.rain < 5 && w.snow < 1; // 기온 비교는 비·눈 없는 날만
  const temp = [
    bucket("cold", "한파 (최고 0℃ 이하)", (w) => dry(w) && w.tmax <= 0),
    bucket("chilly", "쌀쌀 (0~10℃)", (w) => dry(w) && w.tmax > 0 && w.tmax <= 10),
    bucket("mild", "선선 (10~20℃)", (w) => dry(w) && w.tmax > 10 && w.tmax <= 20),
    bucket("warm", "따뜻 (20~30℃)", (w) => dry(w) && w.tmax > 20 && w.tmax < 30),
    bucket("hot", "더움 (30~33℃)", (w) => dry(w) && w.tmax >= 30 && w.tmax < 33),
    bucket("heat", "폭염 (33℃ 이상)", (w) => dry(w) && w.tmax >= 33),
  ];
  const snow = bucket("snow", "눈 쌓인 날 (1cm 이상)", (w) => w.snow >= 1);

  /* --- 대분류별 날씨 민감도 */
  const catVals = new Map<string, Map<string, number>>();
  for (const r of cat) {
    const m = catVals.get(r.category_code) ?? new Map<string, number>();
    const d = String(r.sales_date);
    m.set(d, (m.get(d) ?? 0) + n(r.net_sales));
    catVals.set(r.category_code, m);
  }
  const catSens: CatSensitivity[] = (cats.data ?? []).map((c) => {
    const idx = indexOf(catVals.get(String(c.code)) ?? new Map(), excluded);
    const avg = (pred: (w: Weather) => boolean) => {
      const xs: number[] = [];
      for (const [d, v] of idx) {
        const w = weather.get(d);
        if (d >= from && w && pred(w)) xs.push(v);
      }
      const m = mean(xs);
      return xs.length >= 3 && m != null ? m - 1 : null;
    };
    return {
      code: String(c.code),
      name: String(c.name),
      rain: avg((w) => w.rain >= 5),
      cold: avg((w) => dry(w) && w.tmax <= 0),
      hot: avg((w) => dry(w) && w.tmax >= 30),
      snow: avg((w) => w.snow >= 1),
    };
  });

  return { scope, asOf, from, days, rain, temp, snow, cats: catSens, stationName, weatherAsOf };
}
