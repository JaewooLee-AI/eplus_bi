"use client";

import { useMemo } from "react";
import { EChart } from "./EChart";
import { CHART_FONT, baseTooltip, tipRow, useChartTokens } from "./theme";
import { krw, signedPct } from "@/lib/format";

type Day = { date: string; sales: number; ly: number | null; holiday: string | null };

/** 일매출 캘린더 히트맵 (순차 인디고-스카이 스케일, 최근 1년) */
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
          return (
            `<div style="margin-bottom:4px;font-weight:600;color:${t.ink2}">${d.date}${d.holiday ? " · " + d.holiday : ""}</div>` +
            tipRow(t.seq[5], "전 지점 매출", krw(d.sales)) +
            (yoy != null ? tipRow("transparent", "전년 같은 요일 대비", signedPct(yoy)) : "")
          );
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
        itemHeight: 130,
        text: [krw(hi), krw(lo)],
        textStyle: { color: t.ink2, fontSize: 11, fontFamily: CHART_FONT },
        inRange: { color: t.seq },
      },
      calendar: {
        top: 26,
        left: 36,
        right: 8,
        cellSize: ["auto", 17],
        range: [days[0]?.date, days[days.length - 1]?.date],
        itemStyle: { color: t.dark ? "#1e293b" : "#f1f5f9", borderColor: t.surface, borderWidth: 2.5, borderRadius: 4 },
        splitLine: { show: false },
        yearLabel: { show: false },
        dayLabel: { firstDay: 1, nameMap: ["일", "월", "화", "수", "목", "금", "토"], color: t.ink2, fontSize: 10, fontFamily: CHART_FONT },
        monthLabel: { nameMap: "ZH", color: t.ink2, fontSize: 11, fontFamily: CHART_FONT, formatter: (p: { M: string }) => `${Number(p.M)}월` },
      },
      series: [
        {
          type: "heatmap",
          coordinateSystem: "calendar",
          itemStyle: { borderRadius: 4 },
          data: days.map((d) => [d.date, d.sales]),
        },
      ],
    };
  }, [days, t]);
  return (
    <div className="overflow-x-auto">
      <div className="min-w-[760px]">
        <EChart option={option} height={180} label="최근 1년 일별 전 지점 매출 캘린더 히트맵" />
      </div>
    </div>
  );
}
