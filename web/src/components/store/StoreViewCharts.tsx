"use client";

import { useMemo } from "react";
import { EChart, type EChartOption } from "@/components/charts/EChart";
import { CHART_FONT, baseAxis, baseTooltip, tipRow, useChartTokens } from "@/components/charts/theme";
import { axisKrw, krw, mmdd, signedPct, ym } from "@/lib/format";

export type DayPoint = { date: string; sales: number; ly: number | null; holiday: string | null; customers: number };
export type MonthPoint = { month: string; sales: number; ly: number | null; partial: boolean };
export type CatPoint = { name: string; sales: number; ly: number };

const WD = "일월화수목금토";
const wd = (d: string) => WD[new Date(d + "T00:00:00").getDay()];

/** 최근 8주 일매출(막대, 지점 색) + 전년 같은 요일(점선) */
export function DailyVsLyChart({ days, slot, storeName }: { days: DayPoint[]; slot: number; storeName: string }) {
  const t = useChartTokens();
  const option = useMemo<EChartOption>(() => {
    const c = t.series[slot];
    const c2 = t.series[(slot + 3) % t.series.length];
    return {
      animation: true,
      animationDuration: 420,
      grid: { left: 8, right: 8, top: 34, bottom: 8, containLabel: true },
      legend: {
        top: 0,
        left: 0,
        itemWidth: 14,
        itemHeight: 8,
        textStyle: { color: t.ink2, fontSize: 11, fontFamily: CHART_FONT },
      },
      tooltip: {
        ...baseTooltip(t),
        trigger: "axis",
        axisPointer: { type: "shadow", shadowStyle: { color: t.grid, opacity: 0.35 } },
        formatter: (ps: { dataIndex: number }[]) => {
          const d = days[ps[0].dataIndex];
          const yoy = d.ly ? d.sales / d.ly - 1 : null;
          return (
            `<div style="margin-bottom:4px;font-weight:600;color:${t.ink2}">${d.date} (${wd(d.date)})${d.holiday ? " · " + d.holiday : ""}</div>` +
            tipRow(c, "매출", krw(d.sales)) +
            tipRow(t.ink2, "전년 같은 요일", krw(d.ly)) +
            (yoy != null ? tipRow("transparent", "전년비", signedPct(yoy)) : "") +
            tipRow("transparent", "객수", `${d.customers.toLocaleString("ko-KR")}명`)
          );
        },
      },
      xAxis: {
        type: "category",
        data: days.map((d) => mmdd(d.date)),
        ...baseAxis(t),
        axisLabel: { color: t.ink2, fontSize: 10, fontFamily: CHART_FONT, interval: 6 },
      },
      yAxis: {
        type: "value",
        ...baseAxis(t),
        axisLine: { show: false },
        axisLabel: { color: t.ink2, fontSize: 11, fontFamily: CHART_FONT, formatter: axisKrw },
      },
      series: [
        {
          name: "올해",
          type: "bar",
          barMaxWidth: 12,
          itemStyle: {
            borderRadius: [4, 4, 0, 0],
            color: {
              type: "linear",
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                { offset: 0, color: c },
                { offset: 1, color: c2 },
              ],
            },
          },
          data: days.map((d) => d.sales || null),
        },
        {
          name: "전년 같은 요일",
          type: "line",
          showSymbol: false,
          smooth: 0.2,
          lineStyle: { color: t.ink2, width: 1.8, type: "dashed" },
          itemStyle: { color: t.ink2 },
          data: days.map((d) => d.ly),
        },
      ],
    };
  }, [t, days, slot]);
  return <EChart option={option} height={260} label={`${storeName} 최근 8주 일매출과 전년 같은 요일 비교`} />;
}

/** 월 매출 올해(실선) vs 전년 같은 기간(점선). 이번 달은 기준일까지 */
export function MonthlyVsLyChart({ months, slot, storeName }: { months: MonthPoint[]; slot: number; storeName: string }) {
  const t = useChartTokens();
  const option = useMemo<EChartOption>(() => {
    const c = t.series[slot];
    const lastIdx = months.length - 1;
    return {
      animation: true,
      animationDuration: 420,
      grid: { left: 8, right: 12, top: 34, bottom: 8, containLabel: true },
      legend: { top: 0, left: 0, itemWidth: 16, itemHeight: 8, textStyle: { color: t.ink2, fontSize: 11, fontFamily: CHART_FONT } },
      tooltip: {
        ...baseTooltip(t),
        trigger: "axis",
        formatter: (ps: { dataIndex: number }[]) => {
          const m = months[ps[0].dataIndex];
          const yoy = m.ly ? m.sales / m.ly - 1 : null;
          return (
            `<div style="margin-bottom:4px;font-weight:600;color:${t.ink2}">${m.month.slice(0, 7)}${m.partial ? " (기준일까지)" : ""}</div>` +
            tipRow(c, "올해", krw(m.sales)) +
            tipRow(t.ink2, "전년 같은 기간", krw(m.ly)) +
            (yoy != null ? tipRow("transparent", "전년비", signedPct(yoy)) : "")
          );
        },
      },
      xAxis: { type: "category", boundaryGap: false, data: months.map((m) => ym(m.month)), ...baseAxis(t) },
      yAxis: {
        type: "value",
        scale: true,
        ...baseAxis(t),
        axisLine: { show: false },
        axisLabel: { color: t.ink2, fontSize: 11, fontFamily: CHART_FONT, formatter: axisKrw },
      },
      series: [
        {
          name: "올해",
          type: "line",
          smooth: 0.25,
          symbol: "circle",
          symbolSize: 7,
          showSymbol: false,
          lineStyle: { color: c, width: 3 },
          itemStyle: { color: c, borderColor: t.surface, borderWidth: 2 },
          areaStyle: {
            color: {
              type: "linear",
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                { offset: 0, color: `${c}33` },
                { offset: 1, color: `${c}00` },
              ],
            },
          },
          data: months.map((m, i) => (i === lastIdx && m.partial ? null : m.sales)),
        },
        {
          name: "전년 같은 기간",
          type: "line",
          smooth: 0.25,
          showSymbol: false,
          lineStyle: { color: t.ink2, width: 1.8, type: "dashed" },
          itemStyle: { color: t.ink2 },
          data: months.map((m, i) => (i === lastIdx && m.partial ? null : m.ly)),
        },
      ],
    };
  }, [t, months, slot]);
  return <EChart option={option} height={240} label={`${storeName} 월 매출 추이와 전년 비교`} />;
}

/** 대분류 이번 달 누적 매출(막대) + 전년 같은 기간(세로 눈금) */
export function CategoryVsLyChart({ cats, slot, storeName }: { cats: CatPoint[]; slot: number; storeName: string }) {
  const t = useChartTokens();
  const data = useMemo(() => [...cats].sort((a, b) => b.sales - a.sales), [cats]);
  const option = useMemo<EChartOption>(() => {
    const c = t.series[slot];
    const c2 = t.series[(slot + 3) % t.series.length];
    return {
      animation: true,
      animationDuration: 420,
      grid: { left: 8, right: 114, top: 30, bottom: 8, containLabel: true },
      legend: {
        top: 0,
        left: 0,
        itemWidth: 12,
        itemHeight: 8,
        textStyle: { color: t.ink2, fontSize: 11, fontFamily: CHART_FONT },
        data: ["이번 달", "전년 같은 기간"],
      },
      tooltip: {
        ...baseTooltip(t),
        trigger: "axis",
        axisPointer: { type: "shadow", shadowStyle: { color: t.grid, opacity: 0.35 } },
        formatter: (ps: { dataIndex: number }[]) => {
          const d = data[ps[0].dataIndex];
          return (
            `<div style="margin-bottom:4px;font-weight:600;color:${t.ink2}">${d.name}</div>` +
            tipRow(c, "이번 달", krw(d.sales)) +
            tipRow(t.ink, "전년 같은 기간", krw(d.ly)) +
            tipRow("transparent", "전년비", d.ly ? signedPct(d.sales / d.ly - 1) : "–")
          );
        },
      },
      xAxis: { type: "value", ...baseAxis(t), axisLine: { show: false }, axisLabel: { show: false } },
      yAxis: {
        type: "category",
        inverse: true,
        data: data.map((d) => d.name),
        ...baseAxis(t),
        splitLine: { show: false },
        axisLabel: { color: t.ink, fontSize: 12, fontWeight: 500, fontFamily: CHART_FONT },
      },
      series: [
        {
          name: "이번 달",
          type: "bar",
          barWidth: 14,
          itemStyle: {
            borderRadius: [0, 7, 7, 0],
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
          data: data.map((d) => d.sales),
        },
        {
          name: "전년 같은 기간",
          type: "scatter",
          symbol: "rect",
          symbolSize: [3, 22],
          itemStyle: { color: t.ink },
          z: 5,
          data: data.map((d) => d.ly),
        },
        {
          name: "라벨",
          type: "scatter",
          symbolSize: 0,
          silent: true,
          tooltip: { show: false },
          data: data.map((d) => Math.max(d.sales, d.ly)),
          label: {
            show: true,
            position: "right",
            distance: 8,
            color: t.ink,
            fontSize: 11,
            fontWeight: 600,
            fontFamily: CHART_FONT,
            formatter: (p: { dataIndex: number }) => {
              const d = data[p.dataIndex];
              if (!d.ly) return krw(d.sales);
              const y = d.sales / d.ly - 1;
              return `${krw(d.sales)}  ${y >= 0 ? "▲" : "▼"} ${Math.abs(y * 100).toFixed(1)}%`;
            },
          },
        },
      ],
    };
  }, [t, data, slot]);
  return <EChart option={option} height={Math.max(220, data.length * 36 + 50)} label={`${storeName} 대분류별 이번 달 매출과 전년 비교`} />;
}
