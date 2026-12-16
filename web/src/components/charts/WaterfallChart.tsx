"use client";

import { useMemo, useState } from "react";
import { EChart } from "./EChart";
import { baseAxis, baseTooltip, tipRow, useChartTokens } from "./theme";
import { axisKrw, krw, won } from "@/lib/format";
import type { WaterfallMonth } from "@/lib/dashboard-data";

const signed = (v: number) => (v > 0 ? "+" : v < 0 ? "−" : "") + krw(Math.abs(v));

/** 월간 현금흐름 워터폴 (가로형: 모바일에서 라벨이 잘리지 않도록) */
export function WaterfallChart({ months }: { months: WaterfallMonth[] }) {
  const t = useChartTokens();
  const [sel, setSel] = useState(months[months.length - 1]?.month ?? "");
  const m = months.find((x) => x.month === sel) ?? months[months.length - 1];

  const option = useMemo(() => {
    if (!m) return {};
    const cats = ["기초 잔액", ...m.steps.map((s) => s.label), "기말 잔액"];
    const base: (number | string)[] = [];
    const vals: { value: number; itemStyle: object; raw: number; kind: string }[] = [];
    let run = m.opening;
    const radius = [4, 4, 4, 4];
    base.push(0);
    vals.push({ value: m.opening, raw: m.opening, kind: "total", itemStyle: { color: t.total, borderRadius: [0, 4, 4, 0] } });
    for (const s of m.steps) {
      if (s.value >= 0) {
        base.push(run);
        run += s.value;
      } else {
        run += s.value;
        base.push(run);
      }
      vals.push({ value: Math.abs(s.value), raw: s.value, kind: "step",
        itemStyle: { color: s.value >= 0 ? t.pos : t.neg, borderRadius: radius } });
    }
    base.push(0);
    vals.push({ value: m.closing, raw: m.closing, kind: "total", itemStyle: { color: t.total, borderRadius: [0, 4, 4, 0] } });

    return {
      animation: false,
      grid: { left: 8, right: 56, top: 8, bottom: 8, containLabel: true },
      tooltip: {
        ...baseTooltip(t),
        trigger: "item",
        formatter: (p: { dataIndex: number; seriesIndex: number }) => {
          const v = vals[p.dataIndex];
          if (!v) return "";
          const c = v.kind === "total" ? t.total : v.raw >= 0 ? t.pos : t.neg;
          return tipRow(c, cats[p.dataIndex], v.kind === "total" ? won(v.raw) : (v.raw >= 0 ? "+" : "") + won(v.raw));
        },
      },
      xAxis: { type: "value", ...baseAxis(t), axisLabel: { color: t.ink2, fontSize: 11, formatter: axisKrw } },
      yAxis: { type: "category", data: cats, inverse: true, ...baseAxis(t), splitLine: { show: false },
        axisLabel: { color: t.ink, fontSize: 12 } },
      series: [
        { type: "bar", stack: "w", data: base, itemStyle: { color: "transparent" }, silent: true, barMaxWidth: 22 },
        {
          type: "bar",
          stack: "w",
          data: vals,
          barMaxWidth: 22,
          label: {
            show: true,
            position: "right",
            color: t.ink,
            fontSize: 11,
            formatter: (p: { dataIndex: number }) => {
              const v = vals[p.dataIndex];
              return v.kind === "total" ? krw(v.raw) : signed(v.raw);
            },
          },
        },
      ],
    };
  }, [m, t]);

  if (!m) return null;
  const sum = m.opening + m.steps.reduce((s, x) => s + x.value, 0);
  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-sm text-ink-2">
          기준 월
          <select
            value={sel}
            onChange={(e) => setSel(e.target.value)}
            className="h-8 rounded-md border border-hairline bg-surface px-2 text-sm text-ink"
          >
            {months.map((x) => (
              <option key={x.month} value={x.month}>
                {x.month.slice(0, 4)}년 {Number(x.month.slice(5, 7))}월
              </option>
            ))}
          </select>
        </label>
        <span className="text-xs text-ink-2">
          <span className="mr-1 inline-block size-2 rounded-full" style={{ background: t.pos }} />증가
          <span className="mr-1 ml-3 inline-block size-2 rounded-full" style={{ background: t.neg }} />감소
        </span>
      </div>
      <EChart option={option} height={44 + (m.steps.length + 2) * 34} label={`${sel} 월간 현금흐름 워터폴`} />
      {Math.abs(sum - m.closing) > 1 && (
        <p className="mt-1 text-xs text-critical">검증: 기초+증감({won(sum)})과 기말({won(m.closing)})이 다릅니다.</p>
      )}
    </div>
  );
}
