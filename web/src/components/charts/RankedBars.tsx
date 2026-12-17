"use client";

import { useMemo } from "react";
import { EChart } from "./EChart";
import { CHART_FONT, baseAxis, baseTooltip, tipRow, useChartTokens } from "./theme";
import { krw, pct } from "@/lib/format";

/** 순위 가로 막대 (다채로운 팔레트 + 그라데이션 필 + 끝에 금액·비중 라벨) */
export function RankedBars({ items, label }: { items: { name: string; amount: number; sub?: string }[]; label: string }) {
  const t = useChartTokens();
  const option = useMemo(() => {
    const total = items.reduce((s, x) => s + x.amount, 0);
    const palette = [t.series[0], t.series[5], t.series[3], t.series[2], t.series[1], t.series[4], t.series[6], t.series[7]];
    return {
      animation: true,
      animationDuration: 420,
      grid: { left: 8, right: 94, top: 4, bottom: 4, containLabel: true },
      tooltip: {
        ...baseTooltip(t),
        trigger: "item",
        formatter: (p: { dataIndex: number }) => {
          const it = items[p.dataIndex];
          const c = palette[p.dataIndex % palette.length];
          return tipRow(c, it.sub ? `${it.name} · ${it.sub}` : it.name, `${krw(it.amount)} (${pct(it.amount / total)})`);
        },
      },
      xAxis: { type: "value", show: false },
      yAxis: {
        type: "category",
        data: items.map((i) => i.name),
        inverse: true,
        ...baseAxis(t),
        splitLine: { show: false },
        axisLine: { lineStyle: { color: t.axis } },
        axisLabel: { color: t.ink, fontSize: 12, fontWeight: 500, fontFamily: CHART_FONT },
      },
      series: [
        {
          type: "bar",
          data: items.map((i, idx) => {
            const c = palette[idx % palette.length];
            const c2 = palette[(idx + 3) % palette.length];
            return {
              value: i.amount,
              itemStyle: {
                borderRadius: [0, 8, 8, 0],
                color: {
                  type: "linear",
                  x: 0,
                  y: 0,
                  x2: 1,
                  y2: 0,
                  colorStops: [
                    { offset: 0, color: c },
                    { offset: 1, color: c2 },
                  ],
                },
              },
            };
          }),
          barMaxWidth: 16,
          showBackground: true,
          backgroundStyle: { color: t.dark ? "rgba(255,255,255,0.04)" : "rgba(79,70,229,0.05)", borderRadius: [0, 8, 8, 0] },
          label: {
            show: true,
            position: "right",
            color: t.ink,
            fontSize: 11,
            fontWeight: 600,
            fontFamily: CHART_FONT,
            formatter: (p: { value: number }) => `${krw(p.value)} · ${pct(p.value / total, 0)}`,
          },
        },
      ],
    };
  }, [items, t]);
  return <EChart option={option} height={items.length * 32 + 12} label={label} />;
}
