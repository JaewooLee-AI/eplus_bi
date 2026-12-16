/** 금액·비율 표시 (한국어 단위) */

const trim = (s: string) => s.replace(/\.0+$|(\.\d*[1-9])0+$/, "$1");

/** 5.76억 · 4,879만 · 9,500 */
export function krw(n: number | null | undefined, digits = 2): string {
  if (n == null || Number.isNaN(n)) return "–";
  const a = Math.abs(n);
  if (a >= 1e8) return trim((n / 1e8).toFixed(a >= 1e10 ? 0 : digits)) + "억";
  if (a >= 1e4) return Math.round(n / 1e4).toLocaleString("ko-KR") + "만";
  return Math.round(n).toLocaleString("ko-KR");
}

/** 원 단위 전체 표기 */
export function won(n: number | null | undefined): string {
  if (n == null) return "–";
  return Math.round(n).toLocaleString("ko-KR") + "원";
}

/** 축 눈금용: 억 단위 1자리 / 만 단위 */
export function axisKrw(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e8) return trim((n / 1e8).toFixed(1)) + "억";
  if (a >= 1e4) return Math.round(n / 1e4).toLocaleString("ko-KR") + "만";
  return String(n);
}

export function pct(n: number | null | undefined, digits = 1): string {
  if (n == null || !Number.isFinite(n)) return "–";
  return (n * 100).toFixed(digits) + "%";
}

/** +1.9% / −3.2% (부호 포함) */
export function signedPct(n: number | null | undefined, digits = 1): string {
  if (n == null || !Number.isFinite(n)) return "–";
  const s = (n * 100).toFixed(digits);
  return (n > 0 ? "+" : n < 0 ? "−" : "") + s.replace("-", "") + "%";
}

export function mmdd(d: string): string {
  return `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
}

export function ym(d: string): string {
  return `${d.slice(2, 4)}.${d.slice(5, 7)}`;
}
