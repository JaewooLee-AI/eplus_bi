/** 상권·시세 데이터 (scripts/fetch_area.py 가 만든 JSON + scripts/fetch_prices.py 가 매일 채우는 market_prices) */
import type { SupabaseClient } from "@supabase/supabase-js";
import area from "@/data/area.json";
import prices from "@/data/prices.json";

export type Poi = { name: string; group: string; kind: string; chain: boolean; lat: number; lon: number; dist: number };
export type AreaStore = {
  code: string;
  dong: string;
  /** true = 실제 주소 좌표, false = 행정동 상가 밀집 중심 (가상 위치) */
  exact?: boolean;
  lat: number;
  lon: number;
  bizInDong: number;
  biz1km: number;
  food1km: number;
  competitors: Record<string, { r500: number; r1000: number }>;
  poi: Poi[];
  population: {
    year: number; total: number; avgAge: number | null;
    kids: number | null; working: number | null; elderly: number | null;
    households: number | null; onePerson: number | null; avgFamily: number | null;
    agedIndex: number | null; employees: number | null;
  } | null;
  apt: { deals: number; medianPerM2: number | null; medianPrice84: number | null } | null;
};
export type AreaData = {
  generatedAt: string;
  radius: number;
  status: { stores: string; population: string; apt: string };
  aptPeriod: { from: string; to: string } | null;
  stores: AreaStore[];
};
export type PriceRow = {
  cat: string; item: string; kind: string; rank: string; unit: string; date: string; region?: string;
  day: number | null; prev_day: number | null; week: number | null; two_weeks: number | null;
  month: number | null; year: number | null; normal: number | null;
};
export type PriceData = { generatedAt: string | null; source: string | null; date: string | null; items: PriceRow[] };

export const AREA = area as unknown as AreaData;
/** DB 가 비었거나 마이그레이션 021 전일 때 쓰는 대체 자료 (scripts/fetch_prices.py --json) */
export const PRICES_FALLBACK = prices as unknown as PriceData;
export const GROUPS = ["마트·슈퍼", "편의점", "신선 전문점"] as const;

/** 우리 신선 품목 ↔ KAMIS 품목·품종 (이름 일부 일치) */
export const PRICE_MAP: { code: string; name: string; item: string; kind?: string }[] = [
  { code: "P01", name: "딸기", item: "딸기" },
  { code: "P02", name: "수박", item: "수박" },
  { code: "P03", name: "상추", item: "상추", kind: "적" },
  { code: "P04", name: "시금치", item: "시금치" },
  { code: "P05", name: "대파", item: "파", kind: "대파" },
  { code: "P06", name: "바나나", item: "바나나" },
  { code: "P07", name: "배추", item: "배추" },
  { code: "P08", name: "오이", item: "오이" },
  { code: "P09", name: "사과", item: "사과" },
  { code: "M01", name: "돼지 삼겹살", item: "돼지", kind: "삼겹살" },
  { code: "M02", name: "돼지 앞다리", item: "돼지", kind: "앞다리" },
  { code: "M03", name: "한우 국거리", item: "소", kind: "양지" },
  { code: "M04", name: "생닭", item: "닭" },
  { code: "M05", name: "소 불고기", item: "소", kind: "설도" }, // KAMIS 에 불고기 부위가 없어 불고기용 설도로 대체
  { code: "S01", name: "고등어", item: "고등어" },
  { code: "S02", name: "오징어", item: "오징어" },
  { code: "S04", name: "굴", item: "굴" },
  { code: "S05", name: "갈치", item: "갈치" },
];

export function matchPrice(m: (typeof PRICE_MAP)[number], items: PriceRow[]): PriceRow | undefined {
  const cands = items.filter((r) => r.item?.includes(m.item) && (!m.kind || r.kind?.includes(m.kind)));
  return cands.find((r) => r.rank?.includes("상")) ?? cands[0];
}

type DbPrice = {
  collected_on: string; cat: string; item: string; kind: string; rank: string; unit: string | null;
  survey_date: string; region: string;
  day: number | null; prev_day: number | null; week: number | null; two_weeks: number | null;
  month: number | null; year: number | null; normal: number | null;
};

const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

/** 가장 최근 수집일의 시세 (market_prices). 없으면 JSON 대체 자료 */
export async function loadPrices(supabase: SupabaseClient): Promise<PriceData & { fromDb: boolean }> {
  const { data: last } = await supabase.from("market_prices").select("collected_on").order("collected_on", { ascending: false }).limit(1);
  const on = last?.[0]?.collected_on as string | undefined;
  if (!on) return { ...PRICES_FALLBACK, fromDb: false };
  const { data, error } = await supabase.from("market_prices").select("*").eq("collected_on", on).limit(1000);
  if (error || !data?.length) return { ...PRICES_FALLBACK, fromDb: false };
  const items: PriceRow[] = (data as DbPrice[]).map((r) => ({
    cat: r.cat, item: r.item, kind: r.kind, rank: r.rank, unit: r.unit ?? "", date: r.survey_date, region: r.region,
    day: num(r.day), prev_day: num(r.prev_day), week: num(r.week), two_weeks: num(r.two_weeks),
    month: num(r.month), year: num(r.year), normal: num(r.normal),
  }));
  const src = new Map<string, string>();
  for (const r of items) if (!src.has(r.cat)) src.set(r.cat, `${r.cat} ${r.region} ${md(r.date)}`);
  const order = ["채소", "과일", "축산", "수산"];
  const used = [...src.entries()].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0])).map(([, v]) => v).join(" · ");
  return { generatedAt: on, source: `KAMIS 일별 부류별 소매가격 (${used})`, date: on, items, fromDb: true };
}

const num = (v: unknown) => (v == null ? null : Number(v));
