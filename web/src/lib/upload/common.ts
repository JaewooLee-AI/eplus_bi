import "server-only";
import * as XLSX from "xlsx";

/** 업로드 파일 공통 처리: 파일 읽기(엑셀·CSV 인코딩 자동), 날짜·금액 해석 */

export const norm = (v: unknown) =>
  String(v ?? "")
    .replace(/\(원\)|\[원\]|원\)/g, "")
    .replace(/[\s()[\]·.:_\-/]/g, "")
    .toLowerCase();

export const ACCOUNT_RE = /(\d{3,6}-\d{2,6}-\d{2,8}(?:-\d{1,3})?)/;

export function decodeText(buf: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf).replace(/^﻿/, "");
  } catch {
    return new TextDecoder("euc-kr").decode(buf); // 한글 엑셀이 저장한 CSV (CP949)
  }
}

export function toNumber(v: unknown): number | null {
  if (v == null) return 0;
  if (typeof v === "number") return Number.isFinite(v) ? Math.round(v) : null;
  const s = String(v).replace(/[,\s원₩]/g, "");
  if (s === "" || s === "-") return 0;
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  return Math.round(Number(s));
}

export const pad = (n: number) => String(n).padStart(2, "0");

/** 날짜/시간 값 → {date:'YYYY-MM-DD', time:'HH:MM:SS'|null} */
export function toDateParts(v: unknown): { date: string; time: string | null } | null {
  if (v == null || v === "") return null;
  if (typeof v === "number") {
    const p = XLSX.SSF.parse_date_code(v);
    if (!p || p.y < 1990) return null;
    const hasTime = v % 1 !== 0;
    return { date: `${p.y}-${pad(p.m)}-${pad(p.d)}`, time: hasTime ? `${pad(p.H)}:${pad(p.M)}:${pad(Math.floor(p.S))}` : null };
  }
  const s = String(v).trim();
  const m = s.match(/^(\d{4})[.\-/년\s]*(\d{1,2})[.\-/월\s]*(\d{1,2})일?(?:[\sT]+(\d{1,2})[:시]?(\d{2})(?:[:분]?(\d{2}))?초?)?$/);
  if (m) {
    const [, y, mo, d, H, M, S] = m;
    return { date: `${y}-${pad(+mo)}-${pad(+d)}`, time: H != null ? `${pad(+H)}:${M}:${S ?? "00"}` : null };
  }
  const c = s.match(/^(\d{4})(\d{2})(\d{2})(?:\s*(\d{2})(\d{2})(\d{2})?)?$/); // 20250101 171700
  if (c) {
    const [, y, mo, d, H, M, S] = c;
    return { date: `${y}-${mo}-${d}`, time: H != null ? `${H}:${M}:${S ?? "00"}` : null };
  }
  return null;
}

export function toTime(v: unknown): string | null {
  if (v == null || v === "") return null;
  if (typeof v === "number") {
    const secs = Math.round((v % 1) * 86400);
    return `${pad(Math.floor(secs / 3600))}:${pad(Math.floor((secs % 3600) / 60))}:${pad(secs % 60)}`;
  }
  const m = String(v).trim().match(/^(\d{1,2})[:시]?(\d{2})(?:[:분]?(\d{2}))?/);
  return m ? `${pad(+m[1])}:${m[2]}:${m[3] ?? "00"}` : null;
}

export function validDate(d: string) {
  const t = Date.parse(d + "T00:00:00Z");
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === d;
}


/** 첫 시트를 2차원 배열로 (raw 값 그대로, 빈 행 포함 → 행 번호 = 엑셀 행 번호) */
export function readGrid(data: Uint8Array, fileName: string): { grid: unknown[][]; sheetName: string } | { error: string } {
  let wb: XLSX.WorkBook;
  try {
    wb = /\.(csv|txt)$/i.test(fileName)
      ? XLSX.read(decodeText(data), { type: "string", raw: true })
      : XLSX.read(data, { type: "array", cellDates: false });
  } catch (e) {
    return { error: `파일을 읽을 수 없습니다: ${e instanceof Error ? e.message : e}` };
  }
  const sheetName = wb.SheetNames[0];
  if (!sheetName) return { error: "시트가 없습니다." };
  const grid = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sheetName], { header: 1, raw: true, defval: null, blankrows: true });
  return { grid, sheetName };
}

/** 상단 n행 안에서 머리글 행 찾기: 별칭 표로 열 위치를 맞추고, accept 조건을 만족하는 첫 행 */
export function findHeader<F extends string>(
  grid: unknown[][],
  aliases: Record<F, string[]>,
  accept: (found: Partial<Record<F, number>>) => boolean,
  maxRows = 30,
): { index: number; col: Partial<Record<F, number>> } | null {
  for (let i = 0; i < Math.min(grid.length, maxRows); i++) {
    const cells = (grid[i] ?? []).map(norm);
    const found: Partial<Record<F, number>> = {};
    (Object.keys(aliases) as F[]).forEach((f) => {
      const idx = cells.findIndex((c, k) => c && aliases[f].some((a) => c === norm(a)) && !Object.values(found).includes(k));
      if (idx >= 0) found[f] = idx;
    });
    if (accept(found)) return { index: i, col: found };
  }
  return null;
}

export const isBlankRow = (r: unknown[]) => r.every((c) => c == null || String(c).trim() === "");
export const isTotalRow = (r: unknown[]) => {
  const first = String(r.find((c) => c != null && String(c).trim() !== "") ?? "").trim();
  return /^(합계|총계|소계|total|※|\*)/i.test(first);
};
