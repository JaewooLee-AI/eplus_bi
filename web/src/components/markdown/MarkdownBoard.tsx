"use client";

import { useDeferredValue, useMemo, useState } from "react";
import { StatTile } from "@/components/ui/Card";
import { buildItems, type CatDay } from "@/components/ordering/OrderingSimulator";
import type { DayWeather } from "@/lib/forecast-data";
import type { FreshItem } from "@/lib/fresh-items";
import type { PriceSignals } from "@/lib/price-signals";
import { krw, mmdd, pct, signedPct, won } from "@/lib/format";

const money = (n: number) => (Math.abs(n) >= 1e4 ? krw(n) : won(n));
import { MD_LIFT, planMarkdown, simulateItem, todaySnapshot, type MarkdownPlan, type SimItem, type Snapshot } from "@/lib/order-sim";

const WD = "일월화수목금토";
const wdOf = (d: string) => WD[new Date(d + "T00:00:00").getDay()];
const day = (d: string) => `${mmdd(d)}(${wdOf(d)})`;
const CAT_NAME: Record<string, string> = { produce: "농산", meat: "축산", seafood: "수산", deli: "델리·반찬" };
const MIN_GAIN = 1000; // 이보다 작으면 스티커 붙일 가치 없음

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

const isWet = (w?: DayWeather) => !!w && ((w.snow ?? 0) >= 1 || (w.rain ?? 0) >= 5 || (w.rainProb ?? 0) >= 60);
function wLabel(w?: DayWeather) {
  if (!w) return "";
  const t = w.tmin != null && w.tmax != null ? `${Math.round(w.tmin)}°/${Math.round(w.tmax)}°` : "";
  const s = (w.snow ?? 0) >= 1 ? "눈" : isWet(w) ? "비" : w.src === "normal" ? "평년 날씨" : "비 없음";
  return `${s} ${t}`.trim();
}

type Cand = { item: SimItem; snap: Snapshot; plan: MarkdownPlan; time: string };

export function MarkdownBoard({
  storeCode, storeName, items, cats, weather, prices,
}: {
  storeCode: string; storeName: string; items: FreshItem[]; cats: Record<string, CatDay[]>; weather: DayWeather[]; prices: PriceSignals;
}) {
  const [safety, setSafety] = useState(0.15);
  const SAFETY = useDeferredValue(safety);
  const simItems = useMemo(() => buildItems(items, cats), [items, cats]);
  const dates = useMemo(() => cats[Object.keys(cats)[0]]?.map((d) => d.date) ?? [], [cats]);
  const today = dates[0];
  const tomorrow = dates[1];
  const wBy = useMemo(() => new Map(weather.map((w) => [w.date, w])), [weather]);
  const wetTomorrow = isWet(wBy.get(tomorrow));

  // 오늘 마감 세일 후보
  const cands: Cand[] = useMemo(() => {
    return simItems
      .map((item) => {
        const snap = todaySnapshot(item, SAFETY, hash(`${storeCode}|${today}|${item.code}`));
        const plan = planMarkdown(item, snap);
        const h = (item.shelf === 1 ? 18 : 17) - (wetTomorrow ? 1 : 0);
        return { item, snap, plan, time: `${h}시` };
      })
      .filter((c) => c.plan.discount > 0 && c.plan.surplus >= 1 && c.plan.recovered >= MIN_GAIN)
      .sort((a, b) => b.plan.recovered - a.plan.recovered);
  }, [simItems, storeCode, today, wetTomorrow, SAFETY]);

  // 내일 발주 조정 (S3 AI 발주, 기본 가정)
  const orders = useMemo(() => {
    if (!tomorrow) return [];
    return simItems
      .map((it, i) => {
        const r = simulateItem(it, { mdDiscount: 0.5, mdSellThrough: 0.6, safety: SAFETY, errMult: 1, sims: 120 }, 1000 + i * 17);
        const p = r.plan[1];
        return { item: it, cur: p.current, ai: p.ai, impact: Math.abs(p.ai - p.current) * it.cost };
      })
      .filter((o) => o.ai !== o.cur)
      .sort((a, b) => b.impact - a.impact);
  }, [simItems, tomorrow, SAFETY]);

  // 카테고리 내일 수요 vs 평소
  const catDiff = Object.entries(cats)
    .map(([code, ds]) => {
      const d = ds[1];
      return { code, diff: d && d.baseline ? d.pred / d.baseline - 1 : 0 };
    })
    .filter((c) => Math.abs(c.diff) >= 0.05);

  // 행사·운영 제안 (규칙)
  const tips: { tag: string; text: string }[] = [];
  if (wetTomorrow) tips.push({ tag: "날씨", text: `내일 ${day(tomorrow)} ${wLabel(wBy.get(tomorrow))} 예보 → 오늘 마감 세일 1시간 앞당김, 내일 신선 발주는 AI 권장대로 조정` });
  const cold = dates.find((d) => {
    const w = wBy.get(d);
    return w && ((w.tmax ?? 99) <= 0 || (w.tmin ?? 99) <= -8);
  });
  if (cold) tips.push({ tag: "한파", text: `${day(cold)} ${wLabel(wBy.get(cold))} → 국거리·전골 재료 묶음 행사 (한우 국거리 + 배추 + 대파)` });
  const payday = dates.find((d) => [10, 25].includes(Number(d.slice(8, 10))));
  if (payday) tips.push({ tag: "급여일", text: `${day(payday)} 급여일 → 정육 프리미엄(한우·소불고기) 진열 확대` });
  // 시세 (KAMIS, 평년 대비 ±20%) — 이번 달 취급 품목만
  const moved = simItems
    .map((it) => ({ it, p: prices.items[it.code] }))
    .filter((x) => x.p?.flag && x.p.vsNormal != null)
    .sort((a, b) => Math.abs(b.p!.vsNormal!) - Math.abs(a.p!.vsNormal!));
  const short = (n: string) => n.replace(/\s+\d\S*$/, ""); // "배추 1포기" → "배추"
  const priceDown = moved.filter((x) => x.p!.flag === "down");
  const priceUp = moved.filter((x) => x.p!.flag === "up");
  if (priceDown.length)
    tips.push({
      tag: "시세",
      text: `${priceDown.slice(0, 3).map((x) => `${short(x.it.name)}(평년 ${signedPct(x.p!.vsNormal!, 0)})`).join(", ")} 시세 하락 → 매입가 낮을 때 전단·행사, 발주 여유 있게`,
    });
  if (priceUp.length)
    tips.push({
      tag: "시세",
      text: `${priceUp.slice(0, 3).map((x) => `${short(x.it.name)}(평년 ${signedPct(x.p!.vsNormal!, 0)})`).join(", ")} 시세 상승 → 판가 점검·대체 품목, 마감 할인은 보수적으로`,
    });
  for (const c of catDiff.filter((c) => Math.abs(c.diff) >= 0.1)) {
    tips.push({
      tag: "수요",
      text: `내일 ${CAT_NAME[c.code]} 수요 평소 대비 ${signedPct(c.diff, 0)} → ${c.diff > 0 ? "진열·발주 늘리기" : "발주 줄이고 오늘 재고 소진 우선"}`,
    });
  }

  const recovered = cands.reduce((s, c) => s + c.plan.recovered, 0);
  const wasteAvoided = cands.reduce((s, c) => s + c.plan.wasteAvoided, 0);

  const message = (() => {
    const L: string[] = [];
    L.push(`[E플러스마트] ${storeName} 점장님`);
    L.push(`${day(today)} 신선 알림입니다.`);
    L.push("");
    L.push("■ 오늘 마감 세일");
    if (cands.length) {
      for (const c of cands.slice(0, 5)) L.push(`· ${c.time} ${c.item.name} ${pct(c.plan.discount, 0)} (남을 예상 ${Math.round(c.plan.surplus)}${c.item.unit})`);
      if (cands.length > 5) L.push(`· 외 ${cands.length - 5}개 품목`);
      L.push(`→ 추가 회수 약 ${money(recovered)}, 폐기 원가 ${money(wasteAvoided)} 감소 예상`);
    } else L.push("· 해당 없음 (남는 재고 적음)");
    if (tomorrow) {
      L.push("");
      L.push(`■ 내일 ${day(tomorrow)} ${wLabel(wBy.get(tomorrow))}`);
      if (catDiff.length) L.push("· " + catDiff.map((c) => `${CAT_NAME[c.code]} ${signedPct(c.diff, 0)}`).join(", ") + " (평소 대비)");
      else L.push("· 신선 수요 평소 수준");
      if (orders.length) {
        L.push("");
        L.push("■ 내일 발주 조정 (진열 목표, 평소 → AI)");
        for (const o of orders.slice(0, 5)) L.push(`· ${o.item.name} ${o.cur} → ${o.ai}`);
      }
    }
    if (tips.length) {
      L.push("");
      L.push("■ 제안");
      for (const t of tips.filter((t) => t.tag !== "수요").slice(0, 4)) L.push(`· ${t.text}`);
    }
    L.push("");
    L.push("자세히: BI > 마감·알림");
    return L.join("\n");
  })();

  const [copied, setCopied] = useState(false);

  if (!today) return null;

  return (
    <>
      <section className="demo-card mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-2xl border border-hairline px-5 py-3">
        <label className="flex min-w-[260px] flex-1 items-center gap-3 text-xs">
          <span className="shrink-0 font-semibold text-ink">지금 매장 발주 여유분</span>
          <input type="range" min={0} max={0.5} step={0.05} value={safety} onChange={(e) => setSafety(Number(e.target.value))} className="flex-1 accent-rose-600" />
          <span className="tabular w-12 text-right font-bold text-rose-700 dark:text-rose-300">+{pct(safety, 0)}</span>
        </label>
        <p className="text-[11px] text-ink-2">평소 판매보다 얼마나 더 받아 두는지 · 높을수록 오늘 남는 재고가 많아집니다 (실제 재고 연동 전 가정값)</p>
      </section>

      <section className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile accent="rose" label={`오늘 ${day(today)} 마감 세일 후보`} value={`${cands.length}개 품목`}
          note={`신선 ${simItems.length}개 품목 중 · 할인 없이 남을 예상 ${Math.round(cands.reduce((s, c) => s + c.plan.surplus, 0))}개`} />
        <StatTile accent="emerald" label="마감 세일로 늘어나는 회수액" value={`+${money(recovered)}`}
          note="할인 안 하고 폐기할 때 대비 · 신선 손님 이동분 차감" />
        <StatTile accent="amber" label="줄어드는 폐기 원가" value={money(wasteAvoided)} note={`월 환산 약 ${money(wasteAvoided * 30)}`} />
        <StatTile accent="indigo" label={`내일 ${tomorrow ? day(tomorrow) : ""} 날씨`} value={wLabel(wBy.get(tomorrow)) || "–"}
          note={wetTomorrow ? "비·눈 예보 → 마감 세일 1시간 앞당김" : "마감 세일 평소 시간"} />
      </section>

      <div className="mt-4 grid gap-4 lg:grid-cols-5">
        <section className="demo-card min-w-0 rounded-2xl border border-hairline p-5 sm:p-6 lg:col-span-3">
          <h2 className="text-[16px] font-bold tracking-tight text-ink">오늘 마감 세일 후보</h2>
          <p className="mt-0.5 text-xs text-ink-2">
            오늘이 판매 마지막 날인 재고 중 저녁까지 다 팔리지 않을 것으로 보는 품목 · 할인율은 할인 안 할 때보다 회수액이 가장 큰 값 · 추가 회수 1,000원 미만은 제외
          </p>
          <div className="mt-3 overflow-x-auto rounded-xl border border-hairline">
            <table className="tabular w-full min-w-[620px] text-xs">
              <thead className="bg-surface-2 text-ink-2">
                <tr className="border-b border-hairline">
                  <th className="px-3 py-2 text-left font-semibold">품목</th>
                  <th className="px-2 py-2 text-right font-semibold">마감 재고 / 전체</th>
                  <th className="px-2 py-2 text-right font-semibold">저녁 예상 판매(품목 전체)</th>
                  <th className="px-2 py-2 text-right font-semibold">남을 예상</th>
                  <th className="px-2 py-2 text-right font-semibold">권장</th>
                  <th className="px-3 py-2 text-right font-semibold">추가 회수</th>
                </tr>
              </thead>
              <tbody>
                {cands.length === 0 && (
                  <tr><td colSpan={6} className="px-3 py-6 text-center text-ink-2">오늘은 마감 세일이 필요한 품목이 없습니다.</td></tr>
                )}
                {cands.map((c) => (
                  <tr key={c.item.code} className="border-b border-hairline/60 last:border-0">
                    <td className="px-3 py-2 font-medium whitespace-nowrap text-ink">
                      {c.item.name} <span className="text-ink-2">· {CAT_NAME[c.item.cat]} · 유통 {c.item.shelf}일</span>
                      {prices.items[c.item.code]?.flag && (
                        <span
                          title="KAMIS 소매가 평년 대비"
                          className={`ml-1.5 rounded-full px-1.5 py-0.5 text-[10px] font-bold ring-1 ${
                            prices.items[c.item.code]!.flag === "up"
                              ? "bg-rose-500/10 text-rose-700 ring-rose-500/30 dark:text-rose-300"
                              : "bg-emerald-500/10 text-emerald-700 ring-emerald-500/30 dark:text-emerald-300"
                          }`}
                        >
                          시세 {signedPct(prices.items[c.item.code]!.vsNormal ?? 0, 0)}
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-2 text-right text-ink">{c.snap.expiring} / {c.snap.onHand}</td>
                    <td className="px-2 py-2 text-right text-ink-2">{c.snap.eveningDemand.toFixed(1)}</td>
                    <td className="px-2 py-2 text-right text-ink">{c.plan.surplus.toFixed(1)}</td>
                    <td className="px-2 py-2 text-right font-bold whitespace-nowrap text-rose-700 dark:text-rose-300">{c.time} {pct(c.plan.discount, 0)}</td>
                    <td className="px-3 py-2 text-right font-semibold text-ink">+{money(c.plan.recovered)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h3 className="mt-5 text-sm font-bold text-ink">행사·운영 제안</h3>
          <ul className="mt-2 space-y-1.5 text-xs">
            {tips.length === 0 && <li className="text-ink-2">해당 없음</li>}
            {tips.map((t, i) => (
              <li key={i} className="flex gap-2">
                <span className="shrink-0 rounded-full bg-violet-500/10 px-2 py-0.5 text-[10px] font-bold text-violet-700 ring-1 ring-violet-500/30 dark:text-violet-300">{t.tag}</span>
                <span className="text-ink">{t.text}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="demo-card min-w-0 rounded-2xl border border-hairline p-5 lg:col-span-2">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[16px] font-bold tracking-tight text-ink">점장 알림톡 미리보기</h2>
            <button
              type="button"
              onClick={() => navigator.clipboard.writeText(message).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })}
              className="rounded-full border border-hairline bg-surface-2 px-3 py-1 text-xs font-semibold text-ink-2 hover:text-ink"
            >
              {copied ? "복사됨" : "문구 복사"}
            </button>
          </div>
          <div className="mt-3 rounded-2xl bg-[#b2c7da] p-3 dark:bg-slate-700">
            <div className="rounded-xl bg-[#fee500] px-3 py-1.5 text-[11px] font-bold text-[#3c1e1e]">알림톡 도착</div>
            <pre className="mt-0 rounded-b-xl bg-white px-3 py-3 font-sans text-[12px] leading-relaxed whitespace-pre-wrap text-[#191919]">{message}</pre>
          </div>
          <button type="button" disabled className="mt-3 w-full cursor-not-allowed rounded-xl bg-surface-2 py-2 text-xs font-semibold text-ink-2">
            발송 (카카오 비즈니스 채널 연결 후 사용)
          </button>
          <p className="mt-2 text-[11px] leading-relaxed text-ink-2">
            지금은 미리보기만 됩니다. 실제 발송은 카카오 비즈니스 채널·알림톡 템플릿 승인과 발송 대행사 계약이 필요합니다.
          </p>
        </section>
      </div>

      <p className="mt-4 text-[11px] leading-relaxed text-ink-2">
        <b>계산 방법</b> · 실제 재고 연동 전이라 오늘 오후 재고는 기존 발주 방식(평소 판매 +{pct(SAFETY, 0)}, 위 슬라이더)으로 며칠 운영한 가상 상태로 재현합니다 (오후까지 하루 수요의 65% 판매).
        저녁 손님은 재고 비율대로 마감 상품을 집고, 할인율 1%p 당 남는 상품이 {MD_LIFT}% 더 팔리며 (30% 할인 → {pct(MD_LIFT * 0.3, 0)}), 신선 상품 손님 일부(할인율 × 50%)가 할인 상품으로 옮겨간다고 가정합니다.
        내일 발주 조정은 신선 발주 시뮬레이터(S3)의 AI 권장값입니다. 시세 제안은 KAMIS 소매가가 평년보다 20% 넘게 오르거나 내린 품목입니다 ({prices.collectedOn ?? "–"} 수집).
      </p>
    </>
  );
}
