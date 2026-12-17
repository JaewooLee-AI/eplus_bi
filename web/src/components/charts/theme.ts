"use client";

import { useSyncExternalStore } from "react";

export const CHART_FONT =
  '"Pretendard Variable", Pretendard, -apple-system, BlinkMacSystemFont, system-ui, Roboto, "Apple SD Gothic Neo", sans-serif';

/** Stitch 디자인 시스템 기반 컬러풀 라이트/다크 팔레트 (지점 1~3 색은 globals.css 와 동기화) */
export type ChartTokens = {
  dark: boolean;
  surface: string;
  ink: string;
  ink2: string;
  grid: string;
  axis: string;
  series: string[]; // 카테고리 슬롯 1~8 (고정 순서)
  pos: string; // 증가
  neg: string; // 감소
  total: string; // 합계 막대
  seq: string[]; // 순차 컬러 100→700
  critical: string;
  warning: string;
};

const LIGHT: ChartTokens = {
  dark: false,
  surface: "#ffffff",
  ink: "#0f172a",
  ink2: "#5b6478",
  grid: "#e2e8f4",
  axis: "#cbd5e1",
  series: ["#4f46e5", "#f97316", "#10b981", "#06b6d4", "#ec4899", "#8b5cf6", "#6366f1", "#f43f5e"],
  pos: "#10b981",
  neg: "#f43f5e",
  total: "#64748b",
  seq: ["#eef2ff", "#c7d2fe", "#7dd3fc", "#38bdf8", "#6366f1", "#4f46e5", "#312e81"],
  critical: "#e11d48",
  warning: "#f59e0b",
};

const DARK: ChartTokens = {
  dark: true,
  surface: "#121a2f",
  ink: "#f1f5f9",
  ink2: "#94a3b8",
  grid: "#24304d",
  axis: "#3b4b6e",
  series: ["#818cf8", "#fb923c", "#34d399", "#22d3ee", "#f472b6", "#a78bfa", "#6366f1", "#fb7185"],
  pos: "#34d399",
  neg: "#fb7185",
  total: "#94a3b8",
  seq: ["#1e1b4b", "#312e81", "#3730a3", "#4f46e5", "#0284c7", "#38bdf8", "#a5f3fc"],
  critical: "#fb7185",
  warning: "#fbbf24",
};

const query = "(prefers-color-scheme: dark)";
function subscribe(cb: () => void) {
  const mq = window.matchMedia(query);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}

export function useChartTokens(): ChartTokens {
  const dark = useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false,
  );
  return dark ? DARK : LIGHT;
}

/** 공통 축·툴팁 스타일 */
export function baseAxis(t: ChartTokens) {
  return {
    axisLine: { lineStyle: { color: t.axis, width: 1 } },
    axisTick: { show: false },
    axisLabel: { color: t.ink2, fontSize: 11, fontFamily: CHART_FONT },
    splitLine: { lineStyle: { color: t.grid, width: 1, type: "dashed" as const } },
  };
}

export function baseTooltip(t: ChartTokens) {
  return {
    backgroundColor: t.dark ? "rgba(18, 26, 47, 0.94)" : "rgba(255, 255, 255, 0.96)",
    borderColor: t.grid,
    borderWidth: 1,
    padding: [10, 14],
    textStyle: { color: t.ink, fontSize: 12, fontFamily: CHART_FONT },
    extraCssText: "border-radius:12px;box-shadow:0 12px 30px -6px rgba(79,70,229,0.18),0 4px 12px -2px rgba(15,23,42,0.08);backdrop-filter:blur(8px);",
  };
}

/** 툴팁 HTML 은 숫자·고정 문자열만 넣는다 (사용자 입력 없음) */
export function tipRow(color: string, label: string, value: string) {
  return `<div style="display:flex;align-items:center;gap:10px;justify-content:space-between;min-width:168px;line-height:1.55">
    <span style="display:flex;align-items:center;gap:6px;color:inherit"><span style="width:8px;height:8px;border-radius:50%;background:${color};flex-shrink:0"></span>${label}</span>
    <b style="font-variant-numeric:tabular-nums">${value}</b></div>`;
}

/** 툴팁에 데이터 문자열(거래처·계좌명 등)을 넣을 때 HTML 이스케이프 */
export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
