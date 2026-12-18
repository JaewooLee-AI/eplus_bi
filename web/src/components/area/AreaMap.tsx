"use client";

import { useMemo } from "react";
import { EChart, type EChartOption } from "@/components/charts/EChart";
import { CHART_FONT, baseTooltip, esc, tipRow, useChartTokens } from "@/components/charts/theme";
import type { Poi } from "@/lib/area-data";

const GROUP_ORDER = ["마트·슈퍼", "편의점", "신선 전문점"];

/** 지점 중심 반경 1km 경쟁 점포 배치도 (지도 타일 없이 거리 기준 좌표, 위 = 북쪽) */
export function AreaMap({ lat, lon, poi, storeName }: { lat: number; lon: number; poi: Poi[]; storeName: string }) {
  const t = useChartTokens();
  const option = useMemo<EChartOption>(() => {
    const kx = Math.cos((lat * Math.PI) / 180) * 111320;
    const ky = 110540;
    const xy = (p: { lat: number; lon: number }) => [Math.round((p.lon - lon) * kx), Math.round((p.lat - lat) * ky)];
    const ring = (r: number) => Array.from({ length: 73 }, (_, i) => [r * Math.cos((i * 5 * Math.PI) / 180), r * Math.sin((i * 5 * Math.PI) / 180)]);
    const ringSeries = [500, 1000].map((r) => ({
      name: `${r}m`,
      type: "line" as const,
      data: ring(r),
      symbol: "none",
      silent: true,
      lineStyle: { color: t.axis, width: 1, type: "dashed" as const },
      tooltip: { show: false },
      z: 1,
    }));
    const groups = GROUP_ORDER.map((g, gi) => ({
      name: g,
      type: "scatter" as const,
      data: poi.filter((p) => p.group === g).map((p) => ({ value: [...xy(p), p.dist], p })),
      symbol: "circle",
      symbolSize: (_: unknown, params: { data: { p: Poi } }) => (params.data.p.chain ? 14 : 8),
      itemStyle: { color: t.series[gi], borderColor: t.surface, borderWidth: 2, opacity: 0.9 },
      z: 3,
    }));
    return {
      animationDuration: 300,
      grid: { left: 8, right: 8, top: 30, bottom: 8 },
      legend: {
        top: 0,
        left: 0,
        itemWidth: 10,
        itemHeight: 10,
        data: [...GROUP_ORDER, storeName],
        textStyle: { color: t.ink2, fontSize: 11, fontFamily: CHART_FONT },
      },
      tooltip: {
        ...baseTooltip(t),
        trigger: "item",
        formatter: (ps: { seriesName: string; color: string; data: { p?: Poi } }) => {
          const p = ps.data.p;
          if (!p) return `<b>${esc(storeName)}</b> (지점 위치, 가상)`;
          return (
            `<div style="margin-bottom:4px;font-weight:600">${esc(p.name)}${p.chain ? " · 체인" : ""}</div>` +
            tipRow(ps.color, esc(p.kind), `${p.dist.toLocaleString()}m`)
          );
        },
      },
      xAxis: { type: "value", min: -1100, max: 1100, show: false },
      yAxis: { type: "value", min: -1100, max: 1100, show: false },
      series: [
        ...ringSeries,
        ...groups,
        {
          name: storeName,
          type: "scatter",
          data: [{ value: [0, 0] }],
          symbol: "pin",
          symbolSize: 30,
          itemStyle: { color: t.critical },
          z: 5,
        },
      ],
    };
  }, [lat, lon, poi, storeName, t]);
  return (
    <div className="mx-auto w-full max-w-[460px]">
      <EChart option={option} height={460} label={`${storeName} 반경 1km 경쟁 점포 배치도`} />
      <p className="text-center text-[11px] text-ink-2">점선 = 500m · 1km · 위 = 북쪽 · 큰 점 = 체인 · 점에 마우스를 올리면 이름</p>
    </div>
  );
}
