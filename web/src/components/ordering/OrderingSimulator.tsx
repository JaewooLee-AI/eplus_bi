"use client";

import { useDeferredValue, useMemo, useState } from "react";
import { EChart, type EChartOption } from "@/components/charts/EChart";
import { CHART_FONT, baseAxis, baseTooltip, tipRow, useChartTokens } from "@/components/charts/theme";
import { StatTile } from "@/components/ui/Card";
import type { FreshItem } from "@/lib/fresh-items";
import { krw, mmdd, pct, signedPct } from "@/lib/format";
import { simulateItem, sumOutcomes, type ItemResult, type SimItem, type SimParams } from "@/lib/order-sim";
import type { PriceSignal, PriceSignals } from "@/lib/price-signals";

export type CatDay = { date: string; pred: number; lo: number; hi: number; baseline: number | null };
export type DayNote = { date: string; label: string }; // 날씨·요일 표시

const CAT_NAME: Record<FreshItem["cat"], string> = { produce: "농산", meat: "축산", seafood: "수산", deli: "델리·반찬" };
const ITEM_NOISE = 0.18; // 대분류 예측 대비 품목 수요의 추가 흔들림
const WD = "일월화수목금토";
const wdOf = (d: string) => WD[new Date(d + "T00:00:00").getDay()];

export function buildItems(items: FreshItem[], cats: Record<string, CatDay[]>): SimItem[] {
  return items
    .filter((it) => cats[it.cat]?.length)
    .map((it) => ({
      ...it,
      days: cats[it.cat].map((d) => {
        const sCat = d.pred > 0 && d.hi > d.pred ? Math.log(d.hi / d.pred) / 1.2816 : 0.1;
        return {
          mu: (d.pred * it.share) / it.price,
          base: ((d.baseline ?? d.pred) * it.share) / it.price,
          sigma: Math.sqrt(sCat * sCat + ITEM_NOISE * ITEM_NOISE),
        };
      }),
    }));
}

function Slider({
  label, value, min, max, step, onChange, fmt, hint,
}: {
  label: string; value: number; min: number; max: number; step: number;
  onChange: (v: number) => void; fmt: (v: number) => string; hint: string;
}) {
  return (
    <label className="block">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="font-semibold text-ink">{label}</span>
        <span className="tabular font-bold text-indigo-700 dark:text-indigo-300">{fmt(value)}</span>
      </div>
      <input
        type="range" min={min} max={max} step={step} value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="mt-1.5 w-full accent-indigo-600"
      />
      <p className="text-[11px] leading-snug text-ink-2">{hint}</p>
    </label>
  );
}

function priceNote(p?: PriceSignal): string | null {
  if (!p?.flag || p.vsNormal == null) return null;
  return p.flag === "up"
    ? `시세 평년 ${signedPct(p.vsNormal, 0)} → 매입가 확인·판가 점검, 대체 품목 검토`
    : `시세 평년 ${signedPct(p.vsNormal, 0)} → 행사 시 수요 늘 수 있어 진열 여유`;
}

/** 시세 칸: 평년 대비 (등락 색) + 1주 전 대비 */
function PriceCell({ p }: { p?: PriceSignal }) {
  if (!p) return <span className="text-ink-2">–</span>;
  const tone = p.flag === "up" ? "text-rose-700 dark:text-rose-300" : p.flag === "down" ? "text-emerald-700 dark:text-emerald-300" : "text-ink";
  return (
    <span title={`KAMIS ${p.label} ${p.day.toLocaleString()}원 (${p.region ?? ""} ${p.surveyDate})`}>
      <span className={`font-semibold ${tone}`}>{p.vsNormal == null ? "–" : signedPct(p.vsNormal, 0)}</span>
      {p.vsWeek != null && <span className="block text-[10px] text-ink-2">1주 {signedPct(p.vsWeek, 0)}</span>}
    </span>
  );
}

/** 이번 달 품목 중 평년 대비 ±20% 넘게 움직인 시세 */
function PriceSummary({ prices, names }: { prices: PriceSignals; names: Map<string, string> }) {
  const list = [...names.keys()].map((c) => prices.items[c]).filter((p): p is PriceSignal => !!p?.flag);
  const up = list.filter((p) => p.flag === "up").sort((a, b) => (b.vsNormal ?? 0) - (a.vsNormal ?? 0));
  const down = list.filter((p) => p.flag === "down").sort((a, b) => (a.vsNormal ?? 0) - (b.vsNormal ?? 0));
  const fmt = (ps: PriceSignal[]) => ps.map((p) => `${names.get(p.code)} ${signedPct(p.vsNormal ?? 0, 0)}`).join(", ");
  if (!Object.keys(prices.items).length) return null;
  return (
    <div className="mt-3 rounded-xl border border-hairline bg-surface-2/50 px-3 py-2.5 text-xs">
      <p className="font-semibold text-ink">
        시세 (KAMIS 소매가, 평년 대비) <span className="font-normal text-ink-2">· {prices.collectedOn} 수집</span>
      </p>
      {!up.length && !down.length && <p className="mt-1 text-ink-2">평년보다 20% 넘게 움직인 품목 없음</p>}
      {up.length > 0 && (
        <p className="mt-1 text-ink"><b className="text-rose-700 dark:text-rose-300">오름</b> {fmt(up)} → 매입가 확인·판가 점검, 대체 품목 검토</p>
      )}
      {down.length > 0 && (
        <p className="mt-0.5 text-ink"><b className="text-emerald-700 dark:text-emerald-300">내림</b> {fmt(down)} → 전단·행사 후보 (마감·알림 화면 제안과 같음)</p>
      )}
      <p className="mt-1 text-[11px] text-ink-2">시세는 참고 정보입니다 · 위 원가/판가는 가정값이라 AI 발주 계산에는 시세를 넣지 않았습니다 (실제 도입 시 매입 원가와 연결)</p>
    </div>
  );
}

function reason(r: ItemResult, notes: DayNote[]): string {
  const { mu, base } = r.tomorrow;
  const diff = base ? mu / base - 1 : 0;
  const parts: string[] = [];
  if (Math.abs(diff) >= 0.05) parts.push(`예측 수요 평소 대비 ${signedPct(diff, 0)} (${notes[0]?.label ?? ""})`);
  const L = r.item.shelf;
  const k = mu > 0 ? r.tomorrow.ai / mu : 1;
  if (k >= 1.12) parts.push(L >= 2 ? `유통 ${L}일이라 남아도 다음 날 판매 → 결품 막게 넉넉히` : "마진이 커서 결품 막게 넉넉히");
  else if (k <= 0.95) parts.push(L === 1 ? "당일 못 팔면 마감·폐기 → 예측보다 적게" : "남으면 폐기 손해가 커서 예측보다 적게");
  else parts.push("예측 수요 수준");
  return parts.join(" · ");
}

export function OrderingSimulator({
  storeName, items, cats, notes, prices,
}: {
  storeName: string; items: FreshItem[]; cats: Record<string, CatDay[]>; notes: DayNote[]; prices: PriceSignals;
}) {
  const t = useChartTokens();
  const [mdDiscount, setMdDiscount] = useState(0.5);
  const [mdSellThrough, setMdSellThrough] = useState(0.6);
  const [safety, setSafety] = useState(0.15);
  const [errMult, setErrMult] = useState(1);
  const params: SimParams = useDeferredValue(useMemo(
    () => ({ mdDiscount, mdSellThrough, safety, errMult, sims: 300 }),
    [mdDiscount, mdSellThrough, safety, errMult],
  ));
  const simItems = useMemo(() => buildItems(items, cats), [items, cats]);
  const results = useMemo(
    () => simItems.map((it, i) => simulateItem(it, params, 1000 + i * 17)),
    [simItems, params],
  );
  const days = simItems[0]?.days.length ?? 0;
  const cur = sumOutcomes(results.map((r) => r.current));
  const ai = sumOutcomes(results.map((r) => r.ai));
  const gain = ai.profit - cur.profit;
  const wasteRate = (o: typeof cur) => (o.purchase ? o.wasteCost / o.purchase : 0);
  const lostRate = (o: typeof cur) => (o.demand ? o.lost / o.demand : 0);
  const sorted = [...results].sort((a, b) => b.ai.profit - b.current.profit - (a.ai.profit - a.current.profit));

  const chart = useMemo<EChartOption>(() => {
    const rows = [...sorted].reverse();
    return {
      animationDuration: 300,
      grid: { left: 8, right: 24, top: 8, bottom: 8, containLabel: true },
      tooltip: {
        ...baseTooltip(t),
        trigger: "axis",
        axisPointer: { type: "shadow" },
        formatter: (ps: { dataIndex: number }[]) => {
          const r = rows[ps[0].dataIndex];
          return (
            `<div style="margin-bottom:4px;font-weight:600">${r.item.name}</div>` +
            tipRow(t.series[0], "이익 차이", krw(r.ai.profit - r.current.profit)) +
            tipRow("transparent", "폐기 원가", `${krw(r.current.wasteCost)} → ${krw(r.ai.wasteCost)}`) +
            tipRow("transparent", "결품률", `${pct(lostRate(r.current))} → ${pct(lostRate(r.ai))}`)
          );
        },
      },
      xAxis: {
        type: "value",
        ...baseAxis(t),
        axisLabel: { color: t.ink2, fontSize: 10, fontFamily: CHART_FONT, formatter: (v: number) => krw(v) },
      },
      yAxis: {
        type: "category",
        data: rows.map((r) => r.item.name),
        ...baseAxis(t),
        axisLabel: { color: t.ink2, fontSize: 11, fontFamily: CHART_FONT },
      },
      series: [
        {
          type: "bar",
          barWidth: 10,
          data: rows.map((r) => {
            const v = Math.round(r.ai.profit - r.current.profit);
            return { value: v, itemStyle: { color: v >= 0 ? t.series[0] : t.series[3], borderRadius: v >= 0 ? [0, 4, 4, 0] : [4, 0, 0, 4] } };
          }),
        },
      ],
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [results, t]);

  if (!results.length) return <p className="mt-6 text-sm text-ink-2">이번 달 시뮬레이션할 신선 품목이 없습니다.</p>;

  return (
    <>
      <section className="demo-card mt-4 rounded-2xl border border-hairline p-5">
        <h2 className="text-sm font-bold text-ink">가정 바꿔 보기</h2>
        <div className="mt-3 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          <Slider label="마감 할인율" value={mdDiscount} min={0.2} max={0.7} step={0.05} onChange={setMdDiscount} fmt={(v) => pct(v, 0)}
            hint="유통기한 마지막 날 남은 상품 할인" />
          <Slider label="마감 할인 판매율" value={mdSellThrough} min={0} max={1} step={0.05} onChange={setMdSellThrough} fmt={(v) => pct(v, 0)}
            hint="할인한 상품 중 팔리는 비율 · 나머지는 폐기" />
          <Slider label="기존 방식 여유분" value={safety} min={0} max={0.4} step={0.05} onChange={setSafety} fmt={(v) => `+${pct(v, 0)}`}
            hint="평소 판매량보다 얼마나 더 받는지" />
          <Slider label="실제 수요 흔들림" value={errMult} min={0.6} max={1.8} step={0.1} onChange={setErrMult} fmt={(v) => `×${v.toFixed(1)}`}
            hint="1보다 크면 예측보다 더 크게 빗나간다고 가정" />
        </div>
      </section>

      <section className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile accent="emerald" label={`매출총이익 차이 (${days}일 · ${results.length}개 품목)`} value={`${gain >= 0 ? "+" : ""}${krw(gain)}`}
          note={`월 환산 ${gain >= 0 ? "+" : ""}${krw((gain * 30) / Math.max(days, 1))} · 기존 ${krw(cur.profit)} → AI ${krw(ai.profit)}`} />
        <StatTile accent="rose" label="폐기 원가 (입고 원가 대비)" value={`${pct(wasteRate(cur))} → ${pct(wasteRate(ai))}`}
          note={`${krw(cur.wasteCost)} → ${krw(ai.wasteCost)}`} />
        <StatTile accent="amber" label="결품률 (못 판 수요)" value={`${pct(lostRate(cur))} → ${pct(lostRate(ai))}`}
          note={`놓친 마진 ${krw(cur.lostMargin)} → ${krw(ai.lostMargin)}`} />
        <StatTile accent="indigo" label="입고 원가" value={`${krw(cur.purchase)} → ${krw(ai.purchase)}`}
          note={`매출 ${krw(cur.revenue)} → ${krw(ai.revenue)} (마감 할인 포함)`} />
      </section>

      <section className="demo-card mt-4 rounded-2xl border border-hairline p-5 sm:p-6">
        <h2 className="text-[16px] font-bold tracking-tight text-ink">
          내일 발주표 · {storeName} · {notes[0] ? `${mmdd(notes[0].date)}(${wdOf(notes[0].date)}) ${notes[0].label}` : ""}
        </h2>
        <p className="mt-0.5 text-xs text-ink-2">
          수량 = 아침 진열 목표(재고 포함) · 실제 발주는 여기서 전날 남은 재고를 뺀 만큼 · AI 권장은 남았을 때 손해(원가 − 마감 회수액)와 모자랄 때 손해(놓친 마진)를 7일 시뮬레이션으로 맞춘 수준
        </p>
        <PriceSummary prices={prices} names={new Map(results.map((r) => [r.item.code, r.item.name]))} />
        <div className="mt-3 overflow-x-auto rounded-xl border border-hairline">
          <table className="tabular w-full min-w-[880px] text-xs">
            <thead className="bg-surface-2 text-ink-2">
              <tr className="border-b border-hairline">
                <th className="px-3 py-2 text-left font-semibold">품목</th>
                <th className="px-2 py-2 text-right font-semibold">원가/판가</th>
                <th className="px-2 py-2 text-right font-semibold" title="KAMIS 소매가 평년 대비 · 1주 전 대비">시세</th>
                <th className="px-2 py-2 text-right font-semibold">유통</th>
                <th className="px-2 py-2 text-right font-semibold">평소 판매</th>
                <th className="px-2 py-2 text-right font-semibold">예측 수요</th>
                <th className="px-2 py-2 text-right font-semibold">기존 목표</th>
                <th className="px-2 py-2 text-right font-semibold">AI 목표</th>
                <th className="px-2 py-2 text-right font-semibold">차이</th>
                <th className="px-3 py-2 text-left font-semibold">이유</th>
              </tr>
            </thead>
            <tbody>
              {(["produce", "meat", "seafood", "deli"] as const).map((c) => {
                const rs = results.filter((r) => r.item.cat === c);
                if (!rs.length) return null;
                return [
                  <tr key={c} className="bg-surface-2/60">
                    <td colSpan={10} className="px-3 py-1.5 text-[11px] font-bold text-ink-2">{CAT_NAME[c]}</td>
                  </tr>,
                  ...rs.map((r) => {
                    const d = r.tomorrow.ai - r.tomorrow.current;
                    return (
                      <tr key={r.item.code} className="border-b border-hairline/60 last:border-0">
                        <td className="px-3 py-2 font-medium whitespace-nowrap text-ink">{r.item.name} <span className="text-ink-2">{r.item.unit}</span></td>
                        <td className="px-2 py-2 text-right text-ink-2">{r.item.cost.toLocaleString()}/{r.item.price.toLocaleString()}</td>
                        <td className="px-2 py-2 text-right"><PriceCell p={prices.items[r.item.code]} /></td>
                        <td className="px-2 py-2 text-right text-ink-2">{r.item.shelf}일</td>
                        <td className="px-2 py-2 text-right text-ink-2">{Math.round(r.tomorrow.base)}</td>
                        <td className="px-2 py-2 text-right text-ink">{Math.round(r.tomorrow.mu)}</td>
                        <td className="px-2 py-2 text-right text-ink">{r.tomorrow.current}</td>
                        <td className="px-2 py-2 text-right font-bold text-ink">{r.tomorrow.ai}</td>
                        <td className={`px-2 py-2 text-right font-semibold ${d > 0 ? "text-emerald-700 dark:text-emerald-300" : d < 0 ? "text-rose-700 dark:text-rose-300" : "text-ink-2"}`}>
                          {d > 0 ? `+${d}` : d}
                        </td>
                        <td className="px-3 py-2 text-ink-2">
                          {reason(r, notes)}
                          {priceNote(prices.items[r.item.code]) && (
                            <span className={`block ${prices.items[r.item.code]?.flag === "up" ? "text-rose-700 dark:text-rose-300" : "text-emerald-700 dark:text-emerald-300"}`}>
                              {priceNote(prices.items[r.item.code])}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  }),
                ];
              })}
            </tbody>
          </table>
        </div>
      </section>

      <div className="mt-4 grid gap-4 lg:grid-cols-5">
        <section className="demo-card min-w-0 rounded-2xl border border-hairline p-5 lg:col-span-2">
          <h2 className="text-[16px] font-bold tracking-tight text-ink">품목별 이익 차이 ({days}일)</h2>
          <p className="mt-0.5 text-xs text-ink-2">AI 발주 − 기존 방식 · 같은 수요 시나리오 {params.sims}개 평균</p>
          <EChart option={chart} height={Math.max(260, results.length * 22)} label="품목별 AI 발주 이익 차이" />
        </section>
        <section className="demo-card min-w-0 rounded-2xl border border-hairline p-5 lg:col-span-3">
          <h2 className="text-[16px] font-bold tracking-tight text-ink">품목별 결과 ({days}일 평균)</h2>
          <div className="mt-3 max-h-[560px] overflow-auto rounded-xl border border-hairline">
            <table className="tabular w-full min-w-[560px] text-xs">
              <thead className="sticky top-0 bg-surface-2 text-ink-2">
                <tr className="border-b border-hairline">
                  <th className="px-3 py-2 text-left font-semibold">품목</th>
                  <th className="px-2 py-2 text-right font-semibold">폐기율 기존→AI</th>
                  <th className="px-2 py-2 text-right font-semibold">결품률 기존→AI</th>
                  <th className="px-2 py-2 text-right font-semibold">이익 기존</th>
                  <th className="px-3 py-2 text-right font-semibold">이익 AI</th>
                </tr>
              </thead>
              <tbody>
                {sorted.map((r) => (
                  <tr key={r.item.code} className="border-b border-hairline/60 last:border-0">
                    <td className="px-3 py-1.5 font-medium text-ink">{r.item.name}</td>
                    <td className="px-2 py-1.5 text-right text-ink-2">{pct(r.current.ordered ? r.current.wasted / r.current.ordered : 0)} → {pct(r.ai.ordered ? r.ai.wasted / r.ai.ordered : 0)}</td>
                    <td className="px-2 py-1.5 text-right text-ink-2">{pct(lostRate(r.current))} → {pct(lostRate(r.ai))}</td>
                    <td className="px-2 py-1.5 text-right text-ink">{krw(r.current.profit)}</td>
                    <td className="px-3 py-1.5 text-right font-semibold text-ink">{krw(r.ai.profit)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <p className="mt-4 text-[11px] leading-relaxed text-ink-2">
        <b>계산 방법</b> · 품목 수요 = 대분류 예측 매출 × 품목 비중 ÷ 판가. 하루하루 무작위 수요(예측 범위 + 품목별 흔들림 {pct(ITEM_NOISE, 0)})를
        {" "}{params.sims}번 만들어 두 방식을 같은 수요로 운영합니다. 매일 아침 목표 수량까지 입고 → 오래된 것부터 판매 → 유통 마지막 날 남은 것은 마감 할인, 그래도 남으면 폐기.
        기존 방식 = 최근 4주 같은 요일 평균 × (1 + 여유분). AI 발주 = 예측 분포의 분위 수준을 품목마다 따로 고름(별도 학습용 시나리오 160개).
        기간 끝 재고는 남은 유통기한 비율만큼만 원가로 인정합니다.
      </p>
    </>
  );
}
