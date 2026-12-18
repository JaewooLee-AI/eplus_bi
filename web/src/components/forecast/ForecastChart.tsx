"use client";

import { useMemo } from "react";
import { EChart, type EChartOption } from "@/components/charts/EChart";
import { CHART_FONT, baseAxis, baseTooltip, tipRow, useChartTokens } from "@/components/charts/theme";
import { axisKrw, krw, mmdd } from "@/lib/format";

type Actual = { date: string; sales: number };
type Fc = { date: string; pred: number; lo: number; hi: number; baseline: number | null };

const WD = "일월화수목금토";
const wd = (d: string) => WD[new Date(d + "T00:00:00").getDay()];

/** 최근 실제 매출(실선) + 예측 중앙값(점선) + 80% 범위(띠) + 기준 방식(회색 점) */
export function ForecastChart({ actual, forecast }: { actual: Actual[]; forecast: Fc[] }) {
  const t = useChartTokens();
  const option = useMemo<EChartOption>(() => {
    const dates = [...actual.map((a) => a.date), ...forecast.map((f) => f.date)];
    const na = actual.length;
    const act = dates.map((_, i) => (i < na ? actual[i].sales : null));
    // 실제 마지막 점과 예측선을 이어 붙임
    const pred = dates.map((_, i) => (i === na - 1 ? actual[na - 1]?.sales ?? null : i >= na ? forecast[i - na].pred : null));
    const lo = dates.map((_, i) => (i >= na ? forecast[i - na].lo : null));
    const band = dates.map((_, i) => (i >= na ? forecast[i - na].hi - forecast[i - na].lo : null));
    const base = dates.map((_, i) => (i >= na ? forecast[i - na].baseline : null));
    const c = t.series[0];
    return {
      animationDuration: 400,
      grid: { left: 8, right: 12, top: 34, bottom: 8, containLabel: true },
      legend: {
        top: 0,
        left: 0,
        itemWidth: 14,
        itemHeight: 8,
        data: ["실제 매출", "예측", "80% 범위", "기준(최근 4주 같은 요일)"],
        textStyle: { color: t.ink2, fontSize: 11, fontFamily: CHART_FONT },
      },
      tooltip: {
        ...baseTooltip(t),
        trigger: "axis",
        formatter: (ps: { dataIndex: number }[]) => {
          const i = ps[0].dataIndex;
          const d = dates[i];
          const head = `<div style="margin-bottom:4px;font-weight:600;color:${t.ink2}">${d} (${wd(d)})</div>`;
          if (i < na) return head + tipRow(c, "실제 매출", krw(actual[i].sales));
          const f = forecast[i - na];
          return (
            head +
            tipRow(c, "예측", krw(f.pred)) +
            tipRow("transparent", "80% 범위", `${krw(f.lo)} ~ ${krw(f.hi)}`) +
            tipRow(t.ink2, "기준(최근 4주 같은 요일)", krw(f.baseline))
          );
        },
      },
      xAxis: {
        type: "category",
        data: dates.map((d) => mmdd(d)),
        boundaryGap: false,
        ...baseAxis(t),
        axisLabel: { color: t.ink2, fontSize: 10, fontFamily: CHART_FONT, interval: 3 },
      },
      yAxis: {
        type: "value",
        scale: true,
        ...baseAxis(t),
        axisLine: { show: false },
        axisLabel: { color: t.ink2, fontSize: 11, fontFamily: CHART_FONT, formatter: axisKrw },
      },
      series: [
        { name: "_lo", type: "line", stack: "band", data: lo, symbol: "none", lineStyle: { opacity: 0 }, silent: true, tooltip: { show: false } },
        {
          name: "80% 범위",
          type: "line",
          stack: "band",
          data: band,
          symbol: "none",
          lineStyle: { opacity: 0 },
          areaStyle: { color: c, opacity: 0.14 },
          itemStyle: { color: c },
          silent: true,
        },
        {
          name: "실제 매출",
          type: "line",
          data: act,
          symbol: "circle",
          symbolSize: 4,
          showSymbol: false,
          lineStyle: { width: 2, color: c },
          itemStyle: { color: c },
        },
        {
          name: "예측",
          type: "line",
          data: pred,
          symbol: "circle",
          symbolSize: 8,
          lineStyle: { width: 2, type: "dashed", color: c },
          itemStyle: { color: c, borderColor: t.surface, borderWidth: 2 },
        },
        {
          name: "기준(최근 4주 같은 요일)",
          type: "line",
          data: base,
          symbol: "rect",
          symbolSize: 7,
          lineStyle: { opacity: 0 },
          itemStyle: { color: t.total },
        },
      ],
      markLine: undefined,
    };
  }, [actual, forecast, t]);
  return <EChart option={option} height={300} label="최근 실제 매출과 향후 예측 매출" />;
}
