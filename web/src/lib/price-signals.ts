/** 우리 신선 품목별 KAMIS 시세 신호 (상권·시세, 신선 발주, 마감·알림이 같은 기준을 씀) */
import type { SupabaseClient } from "@supabase/supabase-js";
import { PRICE_MAP, loadPrices, matchPrice } from "@/lib/area-data";

/** 평년 대비 이 비율 이상 움직이면 표시 */
export const PRICE_FLAG = 0.2;

export type PriceSignal = {
  code: string; // fresh-items 코드
  label: string; // KAMIS 품종·단위
  day: number;
  vsNormal: number | null;
  vsWeek: number | null;
  vsMonth: number | null;
  flag: "up" | "down" | null;
  surveyDate: string;
  region: string | null;
};
export type PriceSignals = { source: string; collectedOn: string | null; items: Record<string, PriceSignal> };

const ch = (day: number | null, base: number | null) => (day && base ? day / base - 1 : null);

export async function loadPriceSignals(supabase: SupabaseClient): Promise<PriceSignals> {
  const p = await loadPrices(supabase);
  const items: Record<string, PriceSignal> = {};
  for (const m of PRICE_MAP) {
    const r = matchPrice(m, p.items);
    if (!r?.day) continue;
    const vsNormal = ch(r.day, r.normal);
    items[m.code] = {
      code: m.code,
      label: [r.kind, r.unit].filter(Boolean).join(" · "),
      day: r.day,
      vsNormal,
      vsWeek: ch(r.day, r.week),
      vsMonth: ch(r.day, r.month),
      flag: vsNormal == null ? null : vsNormal >= PRICE_FLAG ? "up" : vsNormal <= -PRICE_FLAG ? "down" : null,
      surveyDate: r.date,
      region: r.region ?? null,
    };
  }
  return { source: p.source ?? "KAMIS", collectedOn: p.date, items };
}
