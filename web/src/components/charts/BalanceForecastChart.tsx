"use client";

import { useMemo } from "react";
import { EChart } from "./EChart";
import { baseAxis, baseTooltip, tipRow, useChartTokens } from "./theme";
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
    return {
      animation: false,
      grid: { left: 8, right: 64, top: 28, bottom: 8, containLabel: true },
      tooltip: {
        ...baseTooltip(t),
        trigger: "axis",
        axisPointer: { type: "line", lineStyle: { color: t.axis, width: 1 } },
        formatter: (ps: { seriesName: string; value: [string, number]; color: string }[]) => {
          const d = ps[0]?.value[0] ?? "";
          return `<div style="margin-bottom:4px;color:${t.ink2}">${d}</div>` +
            ps.map((p) => tipRow(p.color, p.seriesName, krw(p.value[1]))).join("");
        },
      },
      xAxis: {
        type: "time",
        ...baseAxis(t),
        splitLine: { show: false },
        axisLabel: { color: t.ink2, fontSize: 11, formatter: (v: number) => {
          const d = new Date(v);
          return `${String(d.getFullYear()).slice(2)}.${d.getMonth() + 1}`;
        } },
      },
      yAxis: { type: "value", min: 0, ...baseAxis(t), axisLine: { show: false }, axisLabel: { color: t.ink2, fontSize: 11, formatter: axisKrw } },
      series: [
        {
          name: "실제 잔액",
          type: "line",
          data: actual,
          showSymbol: false,
          lineStyle: { width: 2, color, cap: "round", join: "round" },
          itemStyle: { color },
          areaStyle: { color, opacity: 0.1 },
          // 현재 잔액은 상단 큰 숫자로 표시 — 끝 라벨은 예측선과 겹쳐서 생략
          markPoint: min
            ? {
                symbol: "circle",
                symbolSize: 9,
                itemStyle: { color, borderColor: t.surface, borderWidth: 2 },
                label: { show: true, position: "right", color: t.ink, fontSize: 11, distance: 6,
                  backgroundColor: t.surface, padding: [1, 3], borderRadius: 3,
                  formatter: () => `최저 ${krw(min.total)} (${mmdd(min.date)})` },
                data: [{ coord: [min.date, min.total] }],
              }
            : undefined,
          markLine: {
            silent: true,
            symbol: "none",
            lineStyle: { color: t.ink2, width: 1.5, type: [6, 4] },
            label: { color: t.ink2, fontSize: 11, position: "insideEndTop", formatter: () => `경보선 ${krw(threshold)}` },
            data: [{ yAxis: threshold }],
          },
        },
        {
          name: "13주 예측",
          type: "line",
          data: fc,
          symbol: "circle",
          symbolSize: 8,
          lineStyle: { width: 2, color, type: [6, 4] },
          itemStyle: { color, borderColor: t.surface, borderWidth: 2 },
          endLabel: { show: true, color: t.ink2, fontSize: 11, formatter: () => "예측" },
        },
      ],
    };
  }, [balance, forecast, asOf, threshold, t]);

  return <EChart option={option} height={300} label="전사 현금 잔액 최근 1년 추이와 13주 예측" />;
}
