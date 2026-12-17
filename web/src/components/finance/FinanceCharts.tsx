"use client";

import { useMemo, useState } from "react";
import { EChart, type EChartOption } from "@/components/charts/EChart";
import { CHART_FONT, baseAxis, baseTooltip, esc, tipRow, useChartTokens } from "@/components/charts/theme";
import { axisKrw, krw, mmdd, pct, signedPct, ym } from "@/lib/format";
import { STORES, STORE_NAME } from "@/lib/stores";

/* ------------------------------------------------------------------ 공통: 지점 선택 */
export function StorePicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div role="group" aria-label="지점 선택" className="inline-flex rounded-xl border border-hairline bg-surface-2 p-1 text-xs">
      {STORES.map((s) => {
        const active = value === s.code;
        return (
          <button
            key={s.code}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(s.code)}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition-all ${
              active
                ? "bg-surface text-ink shadow-xs ring-1 ring-hairline"
                : "text-ink-2 hover:text-ink"
            }`}
          >
            <span aria-hidden className="size-2 rounded-full" style={{ background: `var(--series-${s.slot + 1})` }} />
            {s.name}
          </button>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ 1. 카드사별 수수료율 */
export type FeeRateRow = {
  store_code: string;
  card_company_name: string;
  actual_rate: number | null;
  contract_rate: number;
  settled_sales: number;
  fee_excess: number;
};

/** 막대 = 실제 수수료율(최근 3개월), 세로 눈금 = 계약 수수료율 */
export function CardFeeChart({ rows, period }: { rows: FeeRateRow[]; period: string }) {
  const t = useChartTokens();
  const [store, setStore] = useState<string>(() => {
    const hit = rows.find((r) => r.fee_excess > 0);
    return hit?.store_code ?? "PN";
  });
  const data = rows
    .filter((r) => r.store_code === store)
    .sort((a, b) => (b.actual_rate ?? 0) - (a.actual_rate ?? 0));

  const option = useMemo<EChartOption>(() => {
    const bar = t.series[5];
    const barEnd = t.series[3];
    return {
      animation: true,
      animationDuration: 400,
      grid: { left: 8, right: 124, top: 30, bottom: 8, containLabel: true },
      legend: {
        top: 0,
        left: 0,
        itemWidth: 12,
        itemHeight: 8,
        textStyle: { color: t.ink2, fontSize: 11, fontFamily: CHART_FONT },
        data: ["실제 수수료율", "계약 수수료율"],
      },
      tooltip: {
        ...baseTooltip(t),
        trigger: "axis",
        axisPointer: { type: "shadow", shadowStyle: { color: t.grid, opacity: 0.35 } },
        formatter: (ps: { dataIndex: number }[]) => {
          const r = data[ps[0].dataIndex];
          const diff = (r.actual_rate ?? 0) - r.contract_rate;
          return (
            `<div style="margin-bottom:4px;font-weight:600;color:${t.ink2}">${esc(r.card_company_name)} · ${period}</div>` +
            tipRow(bar, "실제", pct(r.actual_rate, 2)) +
            tipRow(t.ink, "계약", pct(r.contract_rate, 2)) +
            tipRow("transparent", "차이", (diff >= 0 ? "+" : "−") + Math.abs(diff * 100).toFixed(2) + "%p") +
            tipRow("transparent", "정산 매출", krw(r.settled_sales)) +
            (r.fee_excess > 0 ? tipRow(t.critical, "초과 수수료", krw(r.fee_excess)) : "")
          );
        },
      },
      xAxis: {
        type: "value",
        min: 0,
        ...baseAxis(t),
        axisLine: { show: false },
        axisLabel: { color: t.ink2, fontSize: 11, fontFamily: CHART_FONT, formatter: (v: number) => (v * 100).toFixed(1) + "%" },
      },
      yAxis: {
        type: "category",
        inverse: true,
        data: data.map((r) => r.card_company_name),
        ...baseAxis(t),
        splitLine: { show: false },
        axisLabel: { color: t.ink, fontSize: 12, fontWeight: 500, fontFamily: CHART_FONT },
      },
      series: [
        {
          name: "실제 수수료율",
          type: "bar",
          barWidth: 14,
          data: data.map((r) => ({
            value: r.actual_rate,
            itemStyle: {
              borderRadius: [0, 7, 7, 0],
              color:
                r.fee_excess > 0
                  ? {
                      type: "linear",
                      x: 0,
                      y: 0,
                      x2: 1,
                      y2: 0,
                      colorStops: [
                        { offset: 0, color: t.series[4] },
                        { offset: 1, color: t.critical },
                      ],
                    }
                  : {
                      type: "linear",
                      x: 0,
                      y: 0,
                      x2: 1,
                      y2: 0,
                      colorStops: [
                        { offset: 0, color: bar },
                        { offset: 1, color: barEnd },
                      ],
                    },
            },
          })),
          label: {
            show: true,
            position: "right",
            color: t.ink,
            fontSize: 11,
            fontWeight: 600,
            fontFamily: CHART_FONT,
            formatter: (p: { dataIndex: number }) => {
              const r = data[p.dataIndex];
              const over = r.fee_excess > 0;
              return pct(r.actual_rate, 2) + (over ? "  ▲ 계약 초과" : "");
            },
          },
        },
        {
          name: "계약 수수료율",
          type: "scatter",
          symbol: "rect",
          symbolSize: [3, 22],
          itemStyle: { color: t.ink },
          z: 5,
          data: data.map((r) => r.contract_rate),
        },
      ],
    };
  }, [t, data, period]);

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <StorePicker value={store} onChange={setStore} />
      </div>
      <EChart option={option} height={Math.max(220, data.length * 34 + 50)} label={`${STORE_NAME[store]} 카드사별 실제 수수료율과 계약 수수료율`} />
    </div>
  );
}

/* ------------------------------------------------------------------ 2. POS 매출 vs 통장 입금 */
export type ReceiptPoint = { store_code: string; channel: string; week_start: string; expected: number; actual: number; diff: number; rate: number | null };
const CHANNELS = [
  { code: "cash", name: "현금" },
  { code: "local_currency", name: "지역화폐" },
  { code: "delivery", name: "배달앱" },
] as const;
const TOL = 0.05;

/** 결제수단별 주간 입금 차이율 (실입금 − 예상) / 예상. 막대 색 = 부호(발산 쌍) */
export function ReceiptDiffCharts({ rows }: { rows: ReceiptPoint[] }) {
  const t = useChartTokens();
  const [store, setStore] = useState<string>(() => {
    const worst = [...rows].sort((a, b) => Math.abs(b.rate ?? 0) - Math.abs(a.rate ?? 0))[0];
    return worst?.store_code ?? "PN";
  });

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <StorePicker value={store} onChange={setStore} />
        <span className="inline-flex flex-wrap items-center gap-3 rounded-full bg-surface-2 px-3 py-1 text-xs font-medium text-ink-2 ring-1 ring-hairline/80">
          <span className="flex items-center gap-1.5">
            <span aria-hidden className="size-2 rounded-full" style={{ background: t.pos }} /> 더 들어옴
          </span>
          <span className="flex items-center gap-1.5">
            <span aria-hidden className="size-2 rounded-full" style={{ background: t.neg }} /> 덜 들어옴
          </span>
          <span>점선 = 허용 ±5%</span>
        </span>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        {CHANNELS.map((c) => (
          <ReceiptMini key={c.code} title={c.name} data={rows.filter((r) => r.store_code === store && r.channel === c.code)} />
        ))}
      </div>
    </div>
  );
}

function ReceiptMini({ title, data }: { title: string; data: ReceiptPoint[] }) {
  const t = useChartTokens();
  const option = useMemo<EChartOption>(() => {
    const maxAbs = Math.max(0.1, ...data.map((d) => Math.abs(d.rate ?? 0)));
    const lim = Math.ceil(maxAbs * 20) / 20; // 5% 단위
    return {
      animation: true,
      animationDuration: 380,
      grid: { left: 4, right: 8, top: 8, bottom: 4, containLabel: true },
      tooltip: {
        ...baseTooltip(t),
        trigger: "axis",
        axisPointer: { type: "shadow", shadowStyle: { color: t.grid, opacity: 0.35 } },
        formatter: (ps: { dataIndex: number }[]) => {
          const d = data[ps[0].dataIndex];
          const out = Math.abs(d.rate ?? 0) > TOL;
          return (
            `<div style="margin-bottom:4px;font-weight:600;color:${t.ink2}">${title} · ${d.week_start} 주</div>` +
            tipRow("transparent", "예상 입금", krw(d.expected)) +
            tipRow("transparent", "실입금", krw(d.actual)) +
            tipRow(d.diff >= 0 ? t.pos : t.neg, "차이", `${d.diff >= 0 ? "+" : "−"}${krw(Math.abs(d.diff))} (${signedPct(d.rate)})`) +
            (out ? `<div style="margin-top:4px;font-weight:600;color:${t.critical}">▲ 허용 범위 초과</div>` : "")
          );
        },
      },
      xAxis: {
        type: "category",
        data: data.map((d) => mmdd(d.week_start)),
        ...baseAxis(t),
        axisLabel: { color: t.ink2, fontSize: 10, fontFamily: CHART_FONT, interval: Math.ceil(data.length / 5) - 1 },
      },
      yAxis: {
        type: "value",
        min: -lim,
        max: lim,
        interval: lim / 2,
        ...baseAxis(t),
        axisLine: { show: false },
        axisLabel: { color: t.ink2, fontSize: 10, fontFamily: CHART_FONT, formatter: (v: number) => Math.round(v * 100) + "%" },
      },
      series: [
        {
          type: "bar",
          barMaxWidth: 10,
          data: data.map((d) => ({
            value: d.rate ?? 0,
            itemStyle: {
              color: (d.rate ?? 0) >= 0 ? t.pos : t.neg,
              borderRadius: (d.rate ?? 0) >= 0 ? [4, 4, 0, 0] : [0, 0, 4, 4],
            },
          })),
          markLine: {
            silent: true,
            symbol: "none",
            label: { show: false },
            lineStyle: { color: t.ink2, type: "dashed", width: 1.5 },
            data: [{ yAxis: TOL }, { yAxis: -TOL }],
          },
        },
      ],
    };
  }, [t, data, title]);
  const flagged = data.filter((d) => Math.abs(d.rate ?? 0) > TOL).length;

  return (
    <div className="rounded-xl border border-hairline bg-surface-2/60 p-3.5 transition-colors hover:bg-surface-2">
      <div className="mb-1 flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-ink">{title}</h3>
        <span
          className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
            flagged
              ? "bg-rose-500/12 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300"
              : "bg-emerald-500/12 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300"
          }`}
        >
          {flagged ? `▲ 초과 ${flagged}주` : "✓ 범위 내"}
        </span>
      </div>
      <EChart option={option} height={150} label={`${title} 주간 입금 차이율`} />
    </div>
  );
}

/* ------------------------------------------------------------------ 3. 지급 일정 */
export type PaymentDay = { date: string; vendor: number; fixed: number; payroll: number };
const KINDS = [
  { key: "vendor", name: "매입 대금", slot: 0 },
  { key: "fixed", name: "고정비(예상)", slot: 3 },
  { key: "payroll", name: "급여·보험(예상)", slot: 2 },
] as const;

export function PaymentScheduleChart({ days }: { days: PaymentDay[] }) {
  const t = useChartTokens();
  const option = useMemo<EChartOption>(() => {
    return {
      animation: true,
      animationDuration: 400,
      grid: { left: 8, right: 8, top: 34, bottom: 8, containLabel: true },
      legend: {
        top: 0,
        left: 0,
        itemWidth: 10,
        itemHeight: 10,
        icon: "roundRect",
        textStyle: { color: t.ink2, fontSize: 11, fontFamily: CHART_FONT },
      },
      tooltip: {
        ...baseTooltip(t),
        trigger: "axis",
        axisPointer: { type: "shadow", shadowStyle: { color: t.grid, opacity: 0.35 } },
        formatter: (ps: { dataIndex: number }[]) => {
          const d = days[ps[0].dataIndex];
          const total = d.vendor + d.fixed + d.payroll;
          return (
            `<div style="margin-bottom:4px;font-weight:600;color:${t.ink2}">${d.date}</div>` +
            KINDS.filter((k) => d[k.key] > 0)
              .map((k) => tipRow(t.series[k.slot], k.name, krw(d[k.key])))
              .join("") +
            `<div style="margin-top:4px;border-top:1px solid ${t.grid};padding-top:4px">${tipRow("transparent", "합계", krw(total))}</div>`
          );
        },
      },
      xAxis: {
        type: "category",
        data: days.map((d) => mmdd(d.date)),
        ...baseAxis(t),
      },
      yAxis: {
        type: "value",
        ...baseAxis(t),
        axisLine: { show: false },
        axisLabel: { color: t.ink2, fontSize: 11, fontFamily: CHART_FONT, formatter: axisKrw },
      },
      series: KINDS.map((k, i) => ({
        name: k.name,
        type: "bar",
        stack: "pay",
        barMaxWidth: 24,
        itemStyle: { color: t.series[k.slot], borderColor: t.surface, borderWidth: 1.5 },
        data: days.map((d) => {
          const top = KINDS.slice(i + 1).every((kk) => d[kk.key] === 0);
          return { value: d[k.key] || null, itemStyle: top ? { borderRadius: [5, 5, 0, 0] } : undefined };
        }),
      })),
    };
  }, [t, days]);
  return <EChart option={option} height={260} label="향후 지급 예정 일별 합계" />;
}

/* ------------------------------------------------------------------ 4. 내부이체 생키 */
export type FlowRow = { month: string; from_alias: string; from_store: string; to_alias: string; to_store: string; times: number; amount: number };

export function TransferSankey({ rows }: { rows: FlowRow[] }) {
  const t = useChartTokens();
  const months = useMemo(() => [...new Set(rows.map((r) => r.month))].sort().reverse(), [rows]);
  const [month, setMonth] = useState(months[1] ?? months[0]);
  const data = rows.filter((r) => r.month === month);

  const option = useMemo<EChartOption>(() => {
    const storeColor = (s: string) => {
      const st = STORES.find((x) => x.code === s);
      return st ? t.series[st.slot] : t.series[5];
    };
    const nodes = new Map<string, { name: string; itemStyle: { color: string; borderRadius: number }; depth: number; label: string }>();
    for (const r of data) {
      const a = `출금 · ${r.from_alias}`;
      const b = `입금 · ${r.to_alias}`;
      if (!nodes.has(a)) nodes.set(a, { name: a, itemStyle: { color: storeColor(r.from_store), borderRadius: 4 }, depth: 0, label: r.from_alias });
      if (!nodes.has(b)) nodes.set(b, { name: b, itemStyle: { color: storeColor(r.to_store), borderRadius: 4 }, depth: 1, label: r.to_alias });
    }
    const outSum = new Map<string, number>();
    const inSum = new Map<string, number>();
    for (const r of data) {
      outSum.set(`출금 · ${r.from_alias}`, (outSum.get(`출금 · ${r.from_alias}`) ?? 0) + r.amount);
      inSum.set(`입금 · ${r.to_alias}`, (inSum.get(`입금 · ${r.to_alias}`) ?? 0) + r.amount);
    }
    return {
      animation: true,
      animationDuration: 450,
      tooltip: {
        ...baseTooltip(t),
        trigger: "item",
        formatter: (p: { dataType: string; data: { source?: string; target?: string; value?: number; times?: number }; name: string; value: number }) => {
          if (p.dataType === "edge") {
            return (
              `<div style="margin-bottom:4px;font-weight:600;color:${t.ink2}">${esc(p.data.source!.slice(5))} → ${esc(p.data.target!.slice(5))}</div>` +
              tipRow("transparent", "금액", krw(p.data.value)) +
              tipRow("transparent", "횟수", `${p.data.times}회`)
            );
          }
          return `${esc(p.name)}<br/><b>${krw(p.value)}</b>`;
        },
      },
      series: [
        {
          type: "sankey",
          left: 4,
          right: 4,
          top: 8,
          bottom: 8,
          nodeWidth: 14,
          nodeGap: 14,
          nodeAlign: "justify",
          layoutIterations: 32,
          draggable: false,
          emphasis: { focus: "adjacency" },
          data: [...nodes.values()].map((nd) => ({ name: nd.name, itemStyle: nd.itemStyle, depth: nd.depth })),
          links: data.map((r) => ({
            source: `출금 · ${r.from_alias}`,
            target: `입금 · ${r.to_alias}`,
            value: r.amount,
            times: r.times,
          })),
          lineStyle: { color: "gradient", opacity: t.dark ? 0.45 : 0.38, curveness: 0.5 },
          label: {
            color: t.ink,
            fontSize: 11,
            fontWeight: 500,
            fontFamily: CHART_FONT,
            formatter: (p: { name: string }) => {
              const sum = outSum.get(p.name) ?? inSum.get(p.name) ?? 0;
              return `${p.name.slice(5)}  ${krw(sum)}`;
            },
          },
          levels: [
            { depth: 0, label: { position: "right" } },
            { depth: 1, label: { position: "left" } },
          ],
        },
      ],
    };
  }, [t, data]);

  const total = data.reduce((s, r) => s + r.amount, 0);
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        <label className="text-xs font-medium text-ink-2" htmlFor="flow-month">
          기준 월
        </label>
        <select
          id="flow-month"
          value={month}
          onChange={(e) => setMonth(e.target.value)}
          className="h-8 rounded-lg border border-hairline bg-surface-2 px-2.5 text-sm font-medium text-ink outline-none focus:border-accent"
        >
          {months.map((m) => (
            <option key={m} value={m}>
              {m.slice(0, 4)}년 {Number(m.slice(5, 7))}월
            </option>
          ))}
        </select>
        <span className="tabular ml-auto rounded-full bg-indigo-500/10 px-3 py-1 text-xs font-semibold text-indigo-700 dark:bg-indigo-400/15 dark:text-indigo-300">
          {ym(month)} 내부이체 합계 {krw(total)} · {data.reduce((s, r) => s + r.times, 0)}회
        </span>
      </div>
      <EChart
        option={option}
        height={Math.max(300, Math.max(new Set(data.map((r) => r.from_alias)).size, new Set(data.map((r) => r.to_alias)).size) * 56)}
        label="지점 간 내부이체 생키 다이어그램"
      />
    </div>
  );
}
