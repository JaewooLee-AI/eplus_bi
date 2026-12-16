"use client";

import { useMemo } from "react";
import { EChart } from "./EChart";
import { baseTooltip, tipRow, useChartTokens } from "./theme";
import { krw, signedPct } from "@/lib/format";

type Day = { date: string; sales: number; ly: number | null; holiday: string | null };

/** 일매출 캘린더 히트맵 (순차 파랑, 최근 1년) */
export function SalesCalendar({ days }: { days: Day[] }) {
  const t = useChartTokens();
  const option = useMemo(() => {
    const vals = days.map((d) => d.sales);
    const lo = Math.min(...vals);
    const hi = Math.max(...vals);
    const map = new Map(days.map((d) => [d.date, d]));
    return {
      animation: false,
      tooltip: {
        ...baseTooltip(t),
        formatter: (p: { value: [string, number] }) => {
          const d = map.get(p.value[0]);
          if (!d) return "";
          const yoy = d.ly ? d.sales / d.ly - 1 : null;
          return `<div style="margin-bottom:4px;color:${t.ink2}">${d.date}${d.holiday ? " · " + d.holiday : ""}</div>` +
            tipRow(t.seq[4], "전 지점 매출", krw(d.sales)) +
            (yoy != null ? tipRow("transparent", "전년 같은 요일 대비", signedPct(yoy)) : "");
        },
      },
      visualMap: {
        min: lo,
        max: hi,
        calculable: false,
        orient: "horizontal",
        left: 0,
        bottom: 0,
        itemWidth: 10,
        itemHeight: 120,
        text: [krw(hi), krw(lo)],
        textStyle: { color: t.ink2, fontSize: 11 },
        inRange: { color: t.seq },
      },
      calendar: {
        top: 24,
        left: 36,
        right: 8,
        cellSize: ["auto", 16],
        range: [days[0]?.date, days[days.length - 1]?.date],
        itemStyle: { color: t.dark ? "#222" : "#f4f4f4", borderColor: t.surface, borderWidth: 2 },
        splitLine: { show: false },
        yearLabel: { show: false },
        dayLabel: { firstDay: 1, nameMap: ["일", "월", "화", "수", "목", "금", "토"], color: t.ink2, fontSize: 10 },
        monthLabel: { nameMap: "ZH", color: t.ink2, fontSize: 11, formatter: (p: { M: string }) => `${Number(p.M)}월` },
      },
      series: [{ type: "heatmap", coordinateSystem: "calendar", data: days.map((d) => [d.date, d.sales]) }],
    };
  }, [days, t]);
  return (
    <div className="overflow-x-auto">
      <div className="min-w-[760px]">
        <EChart option={option} height={172} label="최근 1년 일별 전 지점 매출 캘린더 히트맵" />
      </div>
    </div>
  );
}
