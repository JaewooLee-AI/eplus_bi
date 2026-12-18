"use client";

import { useMemo } from "react";
import { EChart, type EChartOption } from "@/components/charts/EChart";
import { CHART_FONT, baseAxis, baseTooltip, tipRow, useChartTokens } from "@/components/charts/theme";
import { pct, signedPct } from "@/lib/format";

export type BucketPoint = {
  label: string;
  days: number;
  sales: number | null;
  customers: number | null;
  deliveryShare: number | null;
};
export type ScatterPoint = { date: string; tmax: number; idx: number; rain: number };

/** 날씨 구간별 "평소 대비 매출" 가로 막대 (0 기준 증감) */
export function BucketBars({ buckets, label }: { buckets: BucketPoint[]; label: string }) {
  const t = useChartTokens();
  const option = useMemo<EChartOption>(() => {
    const rows = [...buckets].reverse(); // 위에서부터 첫 구간
    return {
      animationDuration: 400,
      grid: { left: 8, right: 56, top: 8, bottom: 8, containLabel: true },
      tooltip: {
        ...baseTooltip(t),
        trigger: "item",
        formatter: (p: { dataIndex: number }) => {
          const b = rows[p.dataIndex];
          return (
            `<div style="margin-bottom:4px;font-weight:600;color:${t.ink2}">${b.label}</div>` +
            tipRow(b.sales != null && b.sales < 0 ? t.neg : t.pos, "매출 (평소 대비)", signedPct(b.sales)) +
            tipRow("transparent", "객수 (평소 대비)", signedPct(b.customers)) +
            tipRow("transparent", "배달 비중", pct(b.deliveryShare)) +
            tipRow("transparent", "해당 일수", `${b.days}일`)
          );
        },
      },
      xAxis: {
        type: "value",
        ...baseAxis(t),
        axisLabel: { color: t.ink2, fontSize: 11, fontFamily: CHART_FONT, formatter: (v: number) => signedPct(v, 0) },
      },
      yAxis: {
        type: "category",
        data: rows.map((b) => `${b.label}  ·  ${b.days}일`),
        ...baseAxis(t),
        axisLine: { show: false },
        axisLabel: { color: t.ink, fontSize: 11, fontFamily: CHART_FONT },
      },
      series: [
        {
          type: "bar",
          barMaxWidth: 16,
          data: rows.map((b) => ({
            value: b.days ? b.sales : null,
            itemStyle: {
              color: (b.sales ?? 0) < 0 ? t.neg : t.pos,
              borderRadius: (b.sales ?? 0) < 0 ? [4, 0, 0, 4] : [0, 4, 4, 0],
            },
          })),
          label: {
            show: true,
            position: "right",
            color: t.ink,
            fontSize: 11,
            fontFamily: CHART_FONT,
            formatter: (p: { value: number | null }) => (p.value == null ? "자료 없음" : signedPct(p.value)),
          },
          markLine: {
            silent: true,
            symbol: "none",
            lineStyle: { color: t.axis, width: 1, type: "solid" },
            label: { show: false },
            data: [{ xAxis: 0 }],
          },
        },
      ],
    };
  }, [buckets, t]);
  return <EChart option={option} height={Math.max(160, buckets.length * 40)} label={label} />;
}

/** 최고기온 × 평소 대비 매출 산점도 — 비 5mm 이상인 날은 다른 색 */
export function TempScatter({ points }: { points: ScatterPoint[] }) {
  const t = useChartTokens();
  const option = useMemo<EChartOption>(() => {
    const dry = points.filter((p) => p.rain < 5);
    const wet = points.filter((p) => p.rain >= 5);
    const toData = (ps: ScatterPoint[]) => ps.map((p) => ({ value: [p.tmax, p.idx - 1], p }));
    return {
      animationDuration: 400,
      grid: { left: 8, right: 16, top: 34, bottom: 8, containLabel: true },
      legend: {
        top: 0,
        left: 0,
        itemWidth: 10,
        itemHeight: 10,
        textStyle: { color: t.ink2, fontSize: 11, fontFamily: CHART_FONT },
      },
      tooltip: {
        ...baseTooltip(t),
        trigger: "item",
        formatter: (x: { data: { p: ScatterPoint }; color: string }) => {
          const p = x.data.p;
          return (
            `<div style="margin-bottom:4px;font-weight:600;color:${t.ink2}">${p.date}</div>` +
            tipRow(x.color, "매출 (평소 대비)", signedPct(p.idx - 1)) +
            tipRow("transparent", "최고기온", `${p.tmax.toFixed(1)}℃`) +
            tipRow("transparent", "강수량", `${p.rain.toFixed(1)}mm`)
          );
        },
      },
      xAxis: {
        type: "value",
        name: "최고기온 ℃",
        nameLocation: "middle",
        nameGap: 26,
        nameTextStyle: { color: t.ink2, fontSize: 11, fontFamily: CHART_FONT },
        ...baseAxis(t),
        splitLine: { show: false },
      },
      yAxis: {
        type: "value",
        ...baseAxis(t),
        axisLine: { show: false },
        axisLabel: { color: t.ink2, fontSize: 11, fontFamily: CHART_FONT, formatter: (v: number) => signedPct(v, 0) },
      },
      series: [
        {
          name: "비 없음·약한 비",
          type: "scatter",
          symbolSize: 8,
          itemStyle: { color: t.total, opacity: 0.45, borderColor: t.surface, borderWidth: 1 },
          data: toData(dry),
        },
        {
          name: "비 5mm 이상",
          type: "scatter",
          symbolSize: 9,
          itemStyle: { color: t.series[3], opacity: 0.9, borderColor: t.surface, borderWidth: 1 },
          data: toData(wet),
          markLine: {
            silent: true,
            symbol: "none",
            lineStyle: { color: t.axis, width: 1, type: "solid" },
            label: { show: false },
            data: [{ yAxis: 0 }],
          },
        },
      ],
    };
  }, [points, t]);
  return <EChart option={option} height={300} label="최고기온과 평소 대비 매출 산점도" />;
}
