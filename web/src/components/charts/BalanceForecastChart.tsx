"use client";

import { useMemo } from "react";
import { EChart } from "./EChart";
import { CHART_FONT, baseAxis, baseTooltip, tipRow, useChartTokens } from "./theme";
import { axisKrw, krw, mmdd } from "@/lib/format";

type Props = {
  balance: { date: string; total: number }[];
  forecast: { week_start: string; projected_balance: number }[];
  asOf: string;
  threshold: number;
};

/** 전사 잔액 1년 추이 + 13주 예측 + 경보선 */
export function BalanceForecastChart({ balance, forecast, asOf, threshold }: Props) {
  const t = useChartTokens();
  const option = useMemo(() => {
    const actual = balance.map((b) => [b.date, b.total]);
    const last = balance[balance.length - 1];
    const fc = [[asOf, last?.total ?? 0], ...forecast.map((f) => [f.week_start, f.projected_balance])];
    const min = balance.reduce((m, b) => (b.total < m.total ? b : m), balance[0]);
    const color = t.series[0];
    const forecastColor = t.series[5];
    return {
      animation: true,
      animationDuration: 450,
      grid: { left: 8, right: 68, top: 28, bottom: 8, containLabel: true },
      tooltip: {
        ...baseTooltip(t),
        trigger: "axis",
        axisPointer: { type: "line", lineStyle: { color: t.series[0], width: 1, type: "dashed" } },
        formatter: (ps: { seriesName: string; value: [string, number]; color: string }[]) => {
          const d = ps[0]?.value[0] ?? "";
          return `<div style="margin-bottom:4px;font-weight:600;color:${t.ink2}">${d}</div>` +
            ps.map((p) => tipRow(typeof p.color === "string" ? p.color : color, p.seriesName, krw(p.value[1]))).join("");
        },
      },
      xAxis: {
        type: "time",
        ...baseAxis(t),
        splitLine: { show: false },
        axisLabel: {
          color: t.ink2,
          fontSize: 11,
          fontFamily: CHART_FONT,
          formatter: (v: number) => {
            const d = new Date(v);
            return `${String(d.getFullYear()).slice(2)}.${d.getMonth() + 1}`;
          },
        },
      },
      yAxis: {
        type: "value",
        min: 0,
        ...baseAxis(t),
        axisLine: { show: false },
        axisLabel: { color: t.ink2, fontSize: 11, fontFamily: CHART_FONT, formatter: axisKrw },
      },
      series: [
        {
          name: "실제 잔액",
          type: "line",
          data: actual,
          showSymbol: false,
          smooth: 0.2,
          lineStyle: {
            width: 3,
            color: {
              type: "linear",
              x: 0,
              y: 0,
              x2: 1,
              y2: 0,
              colorStops: [
                { offset: 0, color },
                { offset: 1, color: t.series[3] },
              ],
            },
            cap: "round",
            join: "round",
          },
          itemStyle: { color },
          areaStyle: {
            color: {
              type: "linear",
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                { offset: 0, color: t.dark ? "rgba(129, 140, 248, 0.34)" : "rgba(79, 70, 229, 0.24)" },
                { offset: 0.65, color: t.dark ? "rgba(34, 211, 238, 0.10)" : "rgba(6, 182, 212, 0.08)" },
                { offset: 1, color: "rgba(6, 182, 212, 0)" },
              ],
            },
          },
          markPoint: min
            ? {
                symbol: "circle",
                symbolSize: 10,
                itemStyle: { color, borderColor: t.surface, borderWidth: 2.5 },
                label: {
                  show: true,
                  position: "right",
                  color: t.ink,
                  fontSize: 11,
                  fontWeight: 600,
                  fontFamily: CHART_FONT,
                  distance: 8,
                  backgroundColor: t.surface,
                  borderColor: t.grid,
                  borderWidth: 1,
                  padding: [3, 7],
                  borderRadius: 6,
                  formatter: () => `최저 ${krw(min.total)} (${mmdd(min.date)})`,
                },
                data: [{ coord: [min.date, min.total] }],
              }
            : undefined,
          markLine: {
            silent: true,
            symbol: "none",
            lineStyle: { color: t.critical, width: 1.5, type: [6, 4] },
            label: {
              color: t.critical,
              fontSize: 11,
              fontWeight: 600,
              fontFamily: CHART_FONT,
              position: "insideEndTop",
              backgroundColor: t.surface,
              padding: [2, 6],
              borderRadius: 4,
              formatter: () => `경보선 ${krw(threshold)}`,
            },
            data: [{ yAxis: threshold }],
          },
        },
        {
          name: "13주 예측",
          type: "line",
          data: fc,
          smooth: 0.2,
          symbol: "circle",
          symbolSize: 8,
          lineStyle: { width: 2.5, color: forecastColor, type: [6, 4] },
          itemStyle: { color: forecastColor, borderColor: t.surface, borderWidth: 2 },
          endLabel: { show: true, color: forecastColor, fontSize: 11, fontWeight: 600, fontFamily: CHART_FONT, formatter: () => "예측" },
        },
      ],
    };
  }, [balance, forecast, asOf, threshold, t]);

  return <EChart option={option} height={300} label="전사 현금 잔액 최근 1년 추이와 13주 예측" />;
}
