import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { WEATHER_STATION } from "@/lib/weather-data";

/** 수요 예측 화면 데이터 — 최신 예측 실행(forecast_runs) 1건 기준 */
export type ForecastDay = {
  date: string;
  pred: number;
  lo: number;
  hi: number;
  baseline: number | null;
  src: "actual" | "short" | "mid" | "normal";
};
export type DayWeather = {
  date: string;
  src: "actual" | "short" | "mid" | "normal";
  tmin: number | null;
  tmax: number | null;
  rainProb: number | null;
  rain: number | null;
  snow: number | null;
  sky: string | null;
};
export type CatForecast = { code: string; name: string; days: ForecastDay[] };
export type Accuracy = { code: string; name: string; model: number; base: number; n: number };

export type ForecastData = {
  scope: string;
  run: { id: number; createdAt: string; dataUntil: string; from: string; to: string; model: string } | null;
  total: ForecastDay[];
  cats: CatForecast[];
  weather: DayWeather[];
  actual: { date: string; sales: number }[]; // 최근 28일 실제 (합계)
  accuracy: Accuracy[]; // TOTAL 먼저
  testFrom: string | null;
  testTo: string | null;
};

const n = (v: unknown) => Number(v ?? 0);
const addDays = (d: string, k: number) => {
  const x = new Date(d + "T00:00:00Z");
  x.setUTCDate(x.getUTCDate() + k);
  return x.toISOString().slice(0, 10);
};

export async function getForecastData(sb: SupabaseClient, scope: string): Promise<ForecastData> {
  const store = scope === "ALL" ? null : scope;
  const runQ = await sb.from("forecast_runs").select("*").order("id", { ascending: false }).limit(1).maybeSingle();
  if (runQ.error) throw new Error(runQ.error.message);
  const cats = await sb.from("pos_categories").select("code, name").order("sort_order");
  if (cats.error) throw new Error(cats.error.message);
  const catName = new Map((cats.data ?? []).map((c) => [String(c.code), String(c.name)]));

  if (!runQ.data) {
    return { scope, run: null, total: [], cats: [], weather: [], actual: [], accuracy: [], testFrom: null, testTo: null };
  }
  const r = runQ.data;
  const run = {
    id: Number(r.id),
    createdAt: String(r.created_at),
    dataUntil: String(r.data_until),
    from: String(r.horizon_from),
    to: String(r.horizon_to),
    model: String(r.model),
  };

  let fq = sb
    .from("demand_forecast")
    .select("store_code, category_code, target_date, pred, lo, hi, baseline, weather_src")
    .eq("run_id", run.id)
    .order("target_date")
    .limit(1000);
  if (store) fq = fq.eq("store_code", store);
  let aq = sb.from("forecast_accuracy").select("*").eq("run_id", run.id).limit(100);
  if (store) aq = aq.eq("store_code", store);
  const recentFrom = addDays(run.dataUntil, -27);
  let pq = sb
    .from("pos_daily_payment")
    .select("store_code, sales_date, total_sales")
    .gte("sales_date", recentFrom)
    .lte("sales_date", run.dataUntil)
    .limit(1000);
  if (store) pq = pq.eq("store_code", store);

  const [fc, acc, pay, wf, wd] = await Promise.all([
    fq,
    aq,
    pq,
    sb.from("weather_forecast").select("*").gte("fcst_date", run.from).lte("fcst_date", run.to).order("fcst_date"),
    // 예측 기간 관측 + 평년 계산용 과거 전체 (일 1행, 약 2년)
    sb
      .from("weather_daily")
      .select("obs_date, temp_min, temp_max, precip_mm, snow_cm")
      .eq("station_id", WEATHER_STATION)
      .order("obs_date", { ascending: false })
      .limit(1000),
  ]);
  for (const q of [fc, acc, pay, wf, wd]) if (q.error) throw new Error(q.error.message);

  /* 예측: 대분류별 · 합계 */
  const byCat = new Map<string, Map<string, ForecastDay>>();
  const tot = new Map<string, ForecastDay>();
  for (const x of fc.data ?? []) {
    const date = String(x.target_date);
    const code = String(x.category_code);
    const day: ForecastDay = {
      date,
      pred: n(x.pred),
      lo: n(x.lo),
      hi: n(x.hi),
      baseline: x.baseline == null ? null : n(x.baseline),
      src: x.weather_src,
    };
    const m = byCat.get(code) ?? new Map<string, ForecastDay>();
    const cur = m.get(date);
    m.set(
      date,
      cur
        ? { ...cur, pred: cur.pred + day.pred, lo: cur.lo + day.lo, hi: cur.hi + day.hi, baseline: (cur.baseline ?? 0) + (day.baseline ?? 0) }
        : day,
    );
    byCat.set(code, m);
    const t = tot.get(date);
    tot.set(
      date,
      t
        ? { ...t, pred: t.pred + day.pred, lo: t.lo + day.lo, hi: t.hi + day.hi, baseline: (t.baseline ?? 0) + (day.baseline ?? 0) }
        : { ...day },
    );
  }
  const catsOut: CatForecast[] = (cats.data ?? [])
    .filter((c) => byCat.has(String(c.code)))
    .map((c) => ({
      code: String(c.code),
      name: String(c.name),
      days: [...byCat.get(String(c.code))!.values()].sort((a, b) => a.date.localeCompare(b.date)),
    }));
  const total = [...tot.values()].sort((a, b) => a.date.localeCompare(b.date));

  /* 날씨: 관측 > 예보 > 평년 */
  const obs = new Map((wd.data ?? []).map((w) => [String(w.obs_date), w]));
  const fcw = new Map((wf.data ?? []).map((w) => [String(w.fcst_date), w]));
  const weather: DayWeather[] = total.map((t) => {
    const o = obs.get(t.date);
    if (o)
      return {
        date: t.date,
        src: "actual",
        tmin: n(o.temp_min),
        tmax: n(o.temp_max),
        rainProb: null,
        rain: n(o.precip_mm),
        snow: o.snow_cm == null ? null : n(o.snow_cm),
        sky: null,
      };
    const f = fcw.get(t.date);
    if (f)
      return {
        date: t.date,
        src: f.source,
        tmin: f.temp_min == null ? null : n(f.temp_min),
        tmax: f.temp_max == null ? null : n(f.temp_max),
        rainProb: f.rain_prob == null ? null : n(f.rain_prob),
        rain: f.precip_mm == null ? null : n(f.precip_mm),
        snow: f.snow_cm == null ? null : n(f.snow_cm),
        sky: f.sky ?? null,
      };
    // 평년: 과거 같은 시기(±7일) 평균 기온, 비(1mm 이상) 온 날 비율
    const md = (s: string) => Date.UTC(2000, Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)));
    const pool = (wd.data ?? []).filter((w) => {
      const diff = Math.abs(md(String(w.obs_date)) - md(t.date)) / 86400000;
      return Math.min(diff, 366 - diff) <= 7 && String(w.obs_date) < t.date;
    });
    const avg = (f: (w: (typeof pool)[number]) => number) => (pool.length ? pool.reduce((a, w) => a + f(w), 0) / pool.length : null);
    const p = avg((w) => (n(w.precip_mm) >= 1 ? 1 : 0));
    return {
      date: t.date,
      src: "normal",
      tmin: avg((w) => n(w.temp_min)),
      tmax: avg((w) => n(w.temp_max)),
      rainProb: p == null ? null : Math.round(p * 100),
      rain: null,
      snow: null,
      sky: null,
    };
  });

  /* 최근 28일 실제 */
  const act = new Map<string, number>();
  for (const p of pay.data ?? []) act.set(String(p.sales_date), (act.get(String(p.sales_date)) ?? 0) + n(p.total_sales));
  const actual = [...act.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([date, sales]) => ({ date, sales }));

  /* 정확도: 지점이 여럿이면 일수 가중 평균 */
  const accMap = new Map<string, { m: number; b: number; n: number }>();
  let testFrom: string | null = null;
  let testTo: string | null = null;
  for (const a of acc.data ?? []) {
    testFrom = String(a.test_from);
    testTo = String(a.test_to);
    const k = String(a.category_code);
    const cur = accMap.get(k) ?? { m: 0, b: 0, n: 0 };
    cur.m += n(a.mape_model) * n(a.n_days);
    cur.b += n(a.mape_base) * n(a.n_days);
    cur.n += n(a.n_days);
    accMap.set(k, cur);
  }
  const order = ["TOTAL", ...(cats.data ?? []).map((c) => String(c.code))];
  const accuracy: Accuracy[] = order
    .filter((k) => accMap.has(k))
    .map((k) => {
      const v = accMap.get(k)!;
      return { code: k, name: k === "TOTAL" ? "매출 합계" : (catName.get(k) ?? k), model: v.m / v.n, base: v.b / v.n, n: v.n };
    });

  return { scope, run, total, cats: catsOut, weather, actual, accuracy, testFrom, testTo };
}
