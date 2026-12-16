"use client";

import { useMemo } from "react";
import { EChart } from "./EChart";
import { baseAxis, baseTooltip, tipRow, useChartTokens } from "./theme";
import { axisKrw, krw, pct, ym } from "@/lib/format";
import { STORES } from "@/lib/stores";

type Pnl = { month: string; store_code: string; sales: number; operating_profit: number };

function byStore(rows: Pnl[], months: string[], f: (r: Pnl) => number) {
  return STORES.map((s) => {
    const m = new Map(rows.filter((r) => r.store_code === s.code).map((r) => [r.month, f(r)]));
    return { store: s, data: months.map((mo) => m.get(mo) ?? null) };
  });
}

/** 지점별 월 영업이익률 (3개 선, 범례 + 끝 라벨) */
export function StoreMarginChart({ pnl, months }: { pnl: Pnl[]; months: string[] }) {
  const t = useChartTokens();
  const option = useMemo(() => {
    const series = byStore(pnl, months, (r) => (r.sales ? r.operating_profit / r.sales : 0));
    return {
      animation: false,
      grid: { left: 8, right: 100, top: 36, bottom: 8, containLabel: true },
      legend: { top: 0, left: 0, icon: "roundRect", itemWidth: 12, itemHeight: 3, textStyle: { color: t.ink2, fontSize: 12 } },
      tooltip: {
        ...baseTooltip(t),
        trigger: "axis",
        axisPointer: { type: "line", lineStyle: { color: t.axis } },
        formatter: (ps: { seriesName: string; value: number; color: string; dataIndex: number }[]) =>
          `<div style="margin-bottom:4px;color:${t.ink2}">${months[ps[0]?.dataIndex ?? 0]?.slice(0, 7)}</div>` +
          ps.map((p) => tipRow(p.color, p.seriesName, pct(p.value))).join(""),
      },
      xAxis: { type: "category", data: months.map(ym), boundaryGap: false, ...baseAxis(t), splitLine: { show: false } },
      yAxis: { type: "value", ...baseAxis(t), axisLine: { show: false },
        axisLabel: { color: t.ink2, fontSize: 11, formatter: (v: number) => `${Math.round(v * 100)}%` } },
      series: series.map(({ store, data }) => ({
        name: store.name,
        type: "line",
        data,
        showSymbol: false,
        lineStyle: { width: 2, color: t.series[store.slot] },
        itemStyle: { color: t.series[store.slot] },
        endLabel: { show: true, color: t.ink, fontSize: 11, formatter: (p: { value: number }) => `${store.name} ${pct(p.value)}` },
        labelLayout: { moveOverlap: "shiftY" },
        markLine: store.slot === 0
          ? { silent: true, symbol: "none", lineStyle: { color: t.axis, width: 1, type: "solid" }, label: { show: false }, data: [{ yAxis: 0 }] }
          : undefined,
      })),
    };
  }, [pnl, months, t]);
  return <EChart option={option} height={280} label="지점별 월 영업이익률 추이" />;
}

/** 지점별 월 매출 누적 막대 */
export function MonthlySalesChart({ pnl, months }: { pnl: Pnl[]; months: string[] }) {
  const t = useChartTokens();
  const option = useMemo(() => {
    const series = byStore(pnl, months, (r) => r.sales);
    return {
      animation: false,
      grid: { left: 8, right: 8, top: 36, bottom: 8, containLabel: true },
      legend: { top: 0, left: 0, icon: "roundRect", itemWidth: 10, itemHeight: 10, textStyle: { color: t.ink2, fontSize: 12 } },
      tooltip: {
        ...baseTooltip(t),
        trigger: "axis",
        axisPointer: { type: "shadow", shadowStyle: { color: t.dark ? "rgba(255,255,255,.04)" : "rgba(0,0,0,.04)" } },
        formatter: (ps: { seriesName: string; value: number; color: string; dataIndex: number }[]) => {
          const total = ps.reduce((s, p) => s + (p.value ?? 0), 0);
          return `<div style="margin-bottom:4px;color:${t.ink2}">${months[ps[0]?.dataIndex ?? 0]?.slice(0, 7)}</div>` +
            ps.map((p) => tipRow(p.color, p.seriesName, krw(p.value))).join("") +
            `<div style="margin-top:4px;border-top:1px solid ${t.grid};padding-top:4px">${tipRow("transparent", "합계", krw(total))}</div>`;
        },
      },
      xAxis: { type: "category", data: months.map(ym), ...baseAxis(t), splitLine: { show: false } },
      yAxis: { type: "value", ...baseAxis(t), axisLine: { show: false }, axisLabel: { color: t.ink2, fontSize: 11, formatter: axisKrw } },
      series: series.map(({ store, data }, i) => ({
        name: store.name,
        type: "bar",
        stack: "sales",
        data,
        barMaxWidth: 24,
        itemStyle: {
          color: t.series[store.slot],
          borderColor: t.surface,
          borderWidth: 1, // 인접 세그먼트 사이 2px 표면 간격
          borderRadius: i === series.length - 1 ? [4, 4, 0, 0] : 0,
        },
      })),
    };
  }, [pnl, months, t]);
  return <EChart option={option} height={280} label="지점별 월 매출 누적 막대" />;
}
