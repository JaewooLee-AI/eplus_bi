import type { Metadata } from "next";
import Link from "next/link";
import { io } from "next/cache";
import { Suspense } from "react";
import { getViewer, EXEC_ROLES } from "@/lib/viewer";
import { AREA, GROUPS, PRICE_MAP, loadPrices, matchPrice, type AreaStore } from "@/lib/area-data";
import { krw, pct, signedPct } from "@/lib/format";
import { STORES, STORE_NAME } from "@/lib/stores";
import { ChartCard } from "@/components/ui/Card";
import { NoAccess, TopBar } from "@/components/ui/TopBar";
import { IconMap } from "@/components/ui/Icons";
import { AreaMap } from "@/components/area/AreaMap";

export const metadata: Metadata = { title: "상권·시세 · E플러스마트 BI" };

export default function AreaPage({ searchParams }: { searchParams: Promise<{ store?: string }> }) {
  return (
    <main className="mx-auto max-w-6xl px-4 pt-4 pb-16 sm:px-6">
      <Suspense fallback={<div className="mt-6 h-96 animate-pulse rounded-2xl bg-surface-2" />}>
        <AreaView searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

const PENDING = "활용신청 후 표시";

/** 3개 지점을 서로 비교해 만든 MD 가설 (규칙 기반) */
function mdHints(s: AreaStore, all: AreaStore[]): string[] {
  const out: string[] = [];
  const max = (f: (x: AreaStore) => number) => Math.max(...all.map(f));
  const near = s.poi.filter((p) => p.chain && p.dist <= 500 && p.group === "마트·슈퍼");
  if (near.length)
    out.push(`체인 ${near.map((p) => `${p.name}(${p.dist}m)`).join(", ")} 근접 → 계란·우유·라면·두부 등 가격 비교 품목을 주 1회 점검하고 신선 품질로 차별화`);
  const fresh = s.competitors["신선 전문점"]?.r1000 ?? 0;
  if (fresh === max((x) => x.competitors["신선 전문점"]?.r1000 ?? 0))
    out.push(`신선 전문점(정육·반찬·청과) ${fresh}곳으로 3개 지점 중 가장 많음 → 정육 당일 손질·반찬 구색으로 전문점 손님 흡수`);
  const conv = s.competitors["편의점"]?.r1000 ?? 0;
  if (conv >= 25) out.push(`편의점 ${conv}곳 → 1인 소포장은 경쟁 치열. 가족 단위 묶음·대용량으로 차별화`);
  if (s.food1km === max((x) => x.food1km))
    out.push(`음식점 ${s.food1km}곳으로 외식·배달 상권 → 저녁 반찬·간편식·밀키트 비중 확대 검토`);
  const mart500 = s.competitors["마트·슈퍼"]?.r500 ?? 0;
  if (mart500 === max((x) => x.competitors["마트·슈퍼"]?.r500 ?? 0))
    out.push(`반경 500m 마트·슈퍼 ${mart500}곳으로 근거리 경쟁이 가장 치열 → 배달·적립 등 재방문 장치`);
  const share = (x: AreaStore, k: "kids" | "elderly") => (x.population?.[k] && x.population.total ? x.population[k]! / x.population.total : 0);
  const oneShare = (x: AreaStore) => (x.population?.onePerson && x.population.households ? x.population.onePerson / x.population.households : 0);
  if (s.population) {
    if (share(s, "elderly") === max((x) => share(x, "elderly")))
      out.push(`65세 이상 ${pct(share(s, "elderly"), 0)}로 3개 지점 중 가장 높음 (평균 ${s.population.avgAge}세) → 반찬·소용량·부드러운 육류, 오전 장보기 시간대 진열 강화`);
    if (share(s, "kids") === max((x) => share(x, "kids")))
      out.push(`0~14세 ${pct(share(s, "kids"), 0)}로 가장 높음 → 유아 가구: 유기농·친환경, 아이 간식·과일 소포장, 주말 대용량`);
    if (oneShare(s) === max(oneShare))
      out.push(`1인 가구 ${pct(oneShare(s), 0)}로 가장 높음 → 1인분 소포장·간편식·저녁 마감 세일 효과 큼`);
  }
  const apt = (x: AreaStore) => x.apt?.medianPerM2 ?? 0;
  if (apt(s) && all.every((x) => apt(x))) {
    const p84 = s.apt?.medianPrice84 ? `84㎡ ${krw(s.apt.medianPrice84)}` : "";
    if (apt(s) === max(apt))
      out.push(`아파트 시세가 3개 지점 중 가장 높음 (${p84}) → 한우·프리미엄 과일·친환경 등 고가 구색과 선물 세트 비중 확대 검토`);
    else if (apt(s) === Math.min(...all.map(apt)))
      out.push(`아파트 시세가 3개 지점 중 가장 낮음 (${p84}) → 가격 민감 상권: 대용량·묶음 할인·전단 행사 품목 중심`);
  }
  if (!out.length) out.push("다른 지점 대비 경쟁 강도가 낮은 편 → 구색 확대 여지");
  return out;
}

async function AreaView({ searchParams }: { searchParams: Promise<{ store?: string }> }) {
  await io();
  const { supabase, user, profile } = await getViewer();
  const { store: requested } = await searchParams;

  const canPick = !!profile && [...EXEC_ROLES, "marketing", "md"].includes(profile.role);
  const isManager = profile?.role === "store_manager" && !!profile.store_code;
  if (!canPick && !isManager) {
    return (
      <>
        <TopBar active="/area" name={profile?.display_name ?? user.email ?? ""} role={profile?.role} asOf={null} showNav={false} />
        <NoAccess title="상권·시세" role={profile?.role} />
      </>
    );
  }
  const isExec = EXEC_ROLES.includes(profile!.role);
  const store = isManager ? profile!.store_code! : STORES.some((s) => s.code === requested) ? requested! : STORES[0].code;
  const all = AREA.stores;
  const s = all.find((x) => x.code === store)!;
  const visible = isManager ? [s] : all;
  const chains = s.poi.filter((p) => p.chain).sort((a, b) => a.dist - b.dist);
  const PRICES = await loadPrices(supabase);
  const prices = PRICE_MAP.map((m) => ({ m, r: matchPrice(m, PRICES.items) })).filter((x) => x.r);

  const rows: { label: string; get: (x: AreaStore) => string }[] = [
    { label: "반경 1km 사업체 (전체)", get: (x) => x.biz1km.toLocaleString() },
    { label: "음식점", get: (x) => x.food1km.toLocaleString() },
    ...GROUPS.map((g) => ({ label: `${g} (500m / 1km)`, get: (x: AreaStore) => `${x.competitors[g]?.r500 ?? 0} / ${x.competitors[g]?.r1000 ?? 0}` })),
    { label: "체인 마트 (1km)", get: (x) => String(x.poi.filter((p) => p.chain && p.group === "마트·슈퍼").length) },
    { label: "거주 인구 (행정동)", get: (x) => (x.population ? `${x.population.total.toLocaleString()}명` : PENDING) },
    { label: "평균 연령", get: (x) => (x.population?.avgAge ? `${x.population.avgAge}세` : PENDING) },
    {
      label: "0~14세 / 65세 이상",
      get: (x) =>
        x.population?.kids && x.population.elderly
          ? `${pct(x.population.kids / x.population.total, 0)} / ${pct(x.population.elderly / x.population.total, 0)}`
          : PENDING,
    },
    {
      label: "가구 · 1인 가구 비율",
      get: (x) =>
        x.population?.households
          ? `${x.population.households.toLocaleString()} · ${x.population.onePerson ? pct(x.population.onePerson / x.population.households, 0) : "–"}`
          : PENDING,
    },
    { label: "평균 가구원", get: (x) => (x.population?.avgFamily ? `${x.population.avgFamily}명` : PENDING) },
    {
      label: "아파트 ㎡당 매매가 (중앙값)",
      get: (x) => (x.apt?.medianPerM2 ? `${krw(x.apt.medianPerM2)} (${x.apt.deals}건)` : PENDING),
    },
    { label: "84㎡ 환산", get: (x) => (x.apt?.medianPrice84 ? krw(x.apt.medianPrice84) : PENDING) },
  ];

  return (
    <>
      <TopBar active="/area" name={profile!.display_name} role={profile!.role} asOf={null} showNav={isExec} />

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <h1 className="flex items-center gap-2.5 text-xl font-bold tracking-tight text-ink">
          <span aria-hidden className="flex size-8 items-center justify-center rounded-xl bg-gradient-to-br from-sky-500 to-indigo-600 text-white shadow-sm">
            <IconMap className="size-4" />
          </span>
          상권·시세 · {STORE_NAME[store]}
        </h1>
        {canPick && (
          <nav aria-label="지점 선택" className="flex rounded-xl border border-hairline bg-surface p-1 text-sm shadow-xs">
            {STORES.map((x) => (
              <Link
                key={x.code}
                href={`/area?store=${x.code}`}
                aria-current={x.code === store ? "page" : undefined}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold transition-all ${
                  x.code === store ? "bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-xs" : "text-ink-2 hover:text-ink"
                }`}
              >
                <span aria-hidden className="size-2 rounded-full" style={{ background: x.code === store ? "#ffffff" : `var(--series-${x.slot + 1})` }} />
                {x.name}
              </Link>
            ))}
          </nav>
        )}
      </div>

      <p className="mt-3 rounded-xl border border-sky-200/80 bg-sky-50/80 px-4 py-2.5 text-xs leading-relaxed text-sky-900 dark:border-sky-500/30 dark:bg-sky-950/40 dark:text-sky-100">
        <b>실제 공공데이터:</b> 주변 점포는 {AREA.status.stores}, 인구·가구는 통계청 SGIS 실제 자료입니다. {all.some((x) => x.exact) && <>{all.filter((x) => x.exact).map((x) => STORE_NAME[x.code]).join("·")}은 실제 주소 위치, </>}
        {all.filter((x) => !x.exact).map((x) => STORE_NAME[x.code]).join("·")}은 주소가 없어 행정동({all.filter((x) => !x.exact).map((x) => x.dong).join("·")}) 상가 밀집 중심을 위치로 잡았습니다.
        인구·소득은 <b>일별 예측이 아니라 MD·가격대 전략</b> 자료이고, 아래 제안은 3개 지점 비교로 만든 <b>가설</b>입니다. 수집 {AREA.generatedAt}
      </p>

      <div className="mt-4 grid gap-4 lg:grid-cols-5">
        <section className="demo-card min-w-0 rounded-2xl border border-hairline p-5 lg:col-span-3">
          <h2 className="text-[16px] font-bold tracking-tight text-ink">반경 1km 경쟁 점포 · {STORE_NAME[store]}</h2>
          <p className="mt-0.5 text-xs text-ink-2">
            마트·슈퍼 {s.competitors["마트·슈퍼"]?.r1000} · 편의점 {s.competitors["편의점"]?.r1000} · 신선 전문점 {s.competitors["신선 전문점"]?.r1000} (정육·청과·수산·반찬)
          </p>
          <AreaMap lat={s.lat} lon={s.lon} poi={s.poi} storeName={STORE_NAME[store]} />
        </section>
        <section className="demo-card min-w-0 rounded-2xl border border-hairline p-5 lg:col-span-2">
          <h2 className="text-[16px] font-bold tracking-tight text-ink">MD 제안 (가설)</h2>
          <ul className="mt-3 space-y-2 text-xs leading-relaxed text-ink">
            {mdHints(s, all).map((h, i) => (
              <li key={i} className="flex gap-2">
                <span aria-hidden className="mt-1.5 size-1.5 shrink-0 rounded-full bg-indigo-500" />
                <span>{h}</span>
              </li>
            ))}
          </ul>
          <h3 className="mt-5 text-sm font-bold text-ink">가까운 체인 점포</h3>
          <ul className="mt-2 space-y-1 text-xs">
            {chains.length === 0 && <li className="text-ink-2">반경 1km 안에 없음</li>}
            {chains.map((p) => (
              <li key={p.name + p.dist} className="flex justify-between gap-3">
                <span className="truncate text-ink">{p.name}</span>
                <span className="tabular shrink-0 text-ink-2">{p.kind} · {p.dist.toLocaleString()}m</span>
              </li>
            ))}
          </ul>
          {!s.apt?.medianPerM2 && (
            <p className="mt-4 text-[11px] leading-relaxed text-ink-2">
              아파트 실거래가(소득 대리 지표)가 들어오면 “프리미엄 정육·가격대” 제안이 추가됩니다.
            </p>
          )}
        </section>
      </div>

      <div className="mt-4">
        <ChartCard accent="cyan" title={isManager ? "상권 요약" : "3개 지점 상권 비교"} subtitle={`점포 = 반경 1km (상가정보, 사업자 등록 기준이라 폐업 반영이 늦을 수 있음) · 인구·가구 = 행정동 (${AREA.status.population.startsWith("SGIS") ? AREA.status.population : "SGIS"})`}>
          <div className="overflow-x-auto rounded-xl border border-hairline">
            <table className="tabular w-full min-w-[520px] text-sm">
              <thead className="bg-surface-2 text-xs text-ink-2">
                <tr className="border-b border-hairline">
                  <th className="px-3 py-2 text-left font-semibold">항목</th>
                  {visible.map((x) => (
                    <th key={x.code} className={`px-3 py-2 text-right font-semibold ${x.code === store ? "text-ink" : ""}`}>
                      {STORE_NAME[x.code]} <span className="font-normal">({x.dong})</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.label} className="border-b border-hairline/60 last:border-0">
                    <td className="px-3 py-2 text-ink-2">{r.label}</td>
                    {visible.map((x) => {
                      const v = r.get(x);
                      return (
                        <td key={x.code} className={`px-3 py-2 text-right ${v === PENDING ? "text-xs text-ink-2/70" : x.code === store ? "font-semibold text-ink" : "text-ink"}`}>
                          {v}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </ChartCard>
      </div>

      <div className="mt-4">
        <ChartCard
          accent="emerald"
          title="농축수산물 시세 (KAMIS)"
          subtitle={PRICES.items.length ? `${PRICES.source} · ${PRICES.fromDb ? `${PRICES.date} 수집 (매일 아침 자동)` : `${PRICES.date} 기준 (수동 수집)`} · 우리 신선 품목과 같은 품목만` : "KAMIS Open-API 키 등록 후 매일 갱신"}
        >
          {prices.length === 0 ? (
            <div className="rounded-xl border border-dashed border-hairline p-5 text-xs leading-relaxed text-ink-2">
              <p className="font-semibold text-ink">준비 중 — KAMIS 인증키가 필요합니다</p>
              <p className="mt-1">
                키가 등록되면 딸기·배추·삼겹살·고등어 등 신선 품목의 오늘 소매가를 1주·1개월·1년 전, 평년과 비교해 보여 줍니다.
                평년보다 20% 이상 오른 품목은 “원가 상승 → 판가·대체 품목 점검”, 20% 이상 내린 품목은 “전단 행사 후보”로 표시합니다.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-hairline">
              <table className="tabular w-full min-w-[640px] text-xs">
                <thead className="bg-surface-2 text-ink-2">
                  <tr className="border-b border-hairline">
                    <th className="px-3 py-2 text-left font-semibold">품목 (KAMIS 품종·단위)</th>
                    <th className="px-2 py-2 text-right font-semibold">오늘</th>
                    <th className="px-2 py-2 text-right font-semibold">1주 전 대비</th>
                    <th className="px-2 py-2 text-right font-semibold">1개월 전 대비</th>
                    <th className="px-2 py-2 text-right font-semibold">1년 전 대비</th>
                    <th className="px-2 py-2 text-right font-semibold">평년 대비</th>
                    <th className="px-3 py-2 text-left font-semibold">판단</th>
                  </tr>
                </thead>
                <tbody>
                  {prices.map(({ m, r }) => {
                    const ch = (b: number | null) => (r!.day && b ? r!.day / b - 1 : null);
                    const vsNormal = ch(r!.normal);
                    const flag = vsNormal == null ? "" : vsNormal >= 0.2 ? "원가 상승 → 판가·대체 품목 점검" : vsNormal <= -0.2 ? "전단 행사 후보" : "";
                    return (
                      <tr key={m.code} className="border-b border-hairline/60 last:border-0">
                        <td className="px-3 py-2 text-ink">
                          {m.name} <span className="text-ink-2">({r!.kind} · {r!.unit})</span>
                        </td>
                        <td className="px-2 py-2 text-right font-semibold text-ink">{r!.day?.toLocaleString()}원</td>
                        {[r!.week, r!.month, r!.year, r!.normal].map((b, i) => {
                          const v = ch(b);
                          return (
                            <td key={i} className={`px-2 py-2 text-right ${v != null && v >= 0.2 ? "text-rose-700 dark:text-rose-300" : v != null && v <= -0.2 ? "text-emerald-700 dark:text-emerald-300" : "text-ink-2"}`}>
                              {signedPct(v, 0)}
                            </td>
                          );
                        })}
                        <td className="px-3 py-2 text-ink">{flag}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </ChartCard>
      </div>

      <p className="mt-4 text-[11px] leading-relaxed text-ink-2">
        <b>데이터</b> · 상가정보: 소상공인시장진흥공단 · 인구·가구: 통계청 SGIS 총조사(행정동, 연 1회) · 소득 대리 지표: 국토교통부 아파트 매매 실거래가(최근 12개월) ·
        시세: KAMIS 소매가(의정부). 상권 자료는 <code>scripts/fetch_area.py</code>(월 1회), 시세는 <code>scripts/fetch_prices.py</code>로 갱신합니다.
        유동인구(경기도 행정동 시간대별 CSV)는 파일 자료라 다음 단계에서 추가합니다.
      </p>
    </>
  );
}
