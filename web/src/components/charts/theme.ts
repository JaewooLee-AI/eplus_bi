"use client";

import { useSyncExternalStore } from "react";

/** dataviz 기준 팔레트: 라이트/다크 각각 선택된 값 (자동 반전 아님) */
export type ChartTokens = {
  dark: boolean;
  surface: string;
  ink: string;
  ink2: string;
  grid: string;
  axis: string;
  series: string[]; // 카테고리 슬롯 1~8 (고정 순서)
  pos: string; // 증가 (발산 쌍: 파랑)
  neg: string; // 감소 (발산 쌍: 빨강)
  total: string; // 합계 막대 (중립)
  seq: string[]; // 순차 파랑 100→700
  critical: string;
  warning: string;
};

const LIGHT: ChartTokens = {
  dark: false,
  surface: "#ffffff",
  ink: "#191919",
  ink2: "#666666",
  grid: "#e7e7e7",
  axis: "#c2c2c2",
  series: ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"],
  pos: "#257de0",
  neg: "#ec4647",
  total: "#8f8f8f",
  seq: ["#cce3fd", "#9dc8f7", "#6aabf1", "#338ced", "#2370cd", "#1757ac", "#0e3d7e"],
  critical: "#dc3c3d",
  warning: "#fbb315",
};

const DARK: ChartTokens = {
  dark: true,
  surface: "#191919",
  ink: "#efefef",
  ink2: "#9c9c9c",
  grid: "#303030",
  axis: "#474747",
  series: ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"],
  pos: "#338ced",
  neg: "#eb6263",
  total: "#6f6f6f",
  seq: ["#0e3d7e", "#0f4a96", "#1757ac", "#1b64be", "#2370cd", "#338ced", "#84b9f3"],
  critical: "#dc3c3d",
  warning: "#fbb315",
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
    axisLabel: { color: t.ink2, fontSize: 11 },
    splitLine: { lineStyle: { color: t.grid, width: 1, type: "solid" as const } },
  };
}

export function baseTooltip(t: ChartTokens) {
  return {
    backgroundColor: t.surface,
    borderColor: t.grid,
    borderWidth: 1,
    textStyle: { color: t.ink, fontSize: 12 },
    extraCssText: "border-radius:8px;box-shadow:0 2px 8px rgba(0,0,0,.12);",
  };
}

/** 툴팁 HTML 은 숫자·고정 문자열만 넣는다 (사용자 입력 없음) */
export function tipRow(color: string, label: string, value: string) {
  return `<div style="display:flex;align-items:center;gap:8px;justify-content:space-between;min-width:160px">
    <span style="display:flex;align-items:center;gap:6px"><span style="width:8px;height:8px;border-radius:50%;background:${color}"></span>${label}</span>
    <b>${value}</b></div>`;
}

/** 툴팁에 데이터 문자열(거래처·계좌명 등)을 넣을 때 HTML 이스케이프 */
export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
