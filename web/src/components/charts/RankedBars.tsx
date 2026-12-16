"use client";

import { useMemo } from "react";
import { EChart } from "./EChart";
import { baseAxis, baseTooltip, tipRow, useChartTokens } from "./theme";
import { krw, pct } from "@/lib/format";

/** 순위 가로 막대 (단일 계열 → 단일 색, 끝에 금액·비중 라벨) */
export function RankedBars({ items, label }: { items: { name: string; amount: number; sub?: string }[]; label: string }) {
  const t = useChartTokens();
  const option = useMemo(() => {
    const total = items.reduce((s, x) => s + x.amount, 0);
    const color = t.series[6]; // 지점 색(1~3)과 겹치지 않는 슬롯
    return {
      animation: false,
      grid: { left: 8, right: 88, top: 4, bottom: 4, containLabel: true },
      tooltip: {
        ...baseTooltip(t),
        trigger: "item",
        formatter: (p: { dataIndex: number }) => {
          const it = items[p.dataIndex];
          return tipRow(color, it.sub ? `${it.name} · ${it.sub}` : it.name, `${krw(it.amount)} (${pct(it.amount / total)})`);
        },
      },
      xAxis: { type: "value", show: false },
      yAxis: { type: "category", data: items.map((i) => i.name), inverse: true, ...baseAxis(t), splitLine: { show: false },
        axisLine: { lineStyle: { color: t.axis } }, axisLabel: { color: t.ink, fontSize: 12 } },
      series: [
        {
          type: "bar",
          data: items.map((i) => i.amount),
          barMaxWidth: 16,
          itemStyle: { color, borderRadius: [0, 4, 4, 0] },
          label: {
            show: true,
            position: "right",
            color: t.ink,
            fontSize: 11,
            formatter: (p: { value: number }) => `${krw(p.value)} · ${pct(p.value / total, 0)}`,
          },
        },
      ],
    };
  }, [items, t]);
  return <EChart option={option} height={items.length * 30 + 12} label={label} />;
}
