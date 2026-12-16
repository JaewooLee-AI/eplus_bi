import type { ReactNode } from "react";

export type TableView = { columns: string[]; rows: (string | number)[][] };

/** 차트 카드: 제목·부제 + 차트 + (선택) 표로 보기 */
export function ChartCard({
  title,
  subtitle,
  children,
  table,
  className = "",
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  table?: TableView;
  className?: string;
}) {
  return (
    <section className={`rounded-2xl border border-hairline bg-surface p-4 sm:p-5 ${className}`}>
      <header className="mb-3">
        <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
        {subtitle && <p className="mt-0.5 text-xs text-ink-2">{subtitle}</p>}
      </header>
      {children}
      {table && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer text-xs text-ink-2 select-none">표로 보기</summary>
          <div className="mt-2 max-h-72 overflow-auto">
            <table className="tabular w-full text-xs">
              <thead className="sticky top-0 bg-surface text-ink-2">
                <tr>
                  {table.columns.map((c, i) => (
                    <th key={c} className={`border-b border-hairline py-1.5 font-medium ${i ? "text-right" : "text-left"}`}>
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.map((r, ri) => (
                  <tr key={ri} className="border-b border-hairline/60">
                    {r.map((v, i) => (
                      <td key={i} className={`py-1.5 ${i ? "text-right" : "text-left"} text-ink`}>
                        {v}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </section>
  );
}

/** 핵심 숫자 타일: 라벨 · 값 · 증감(비교 기준 명시) */
export function StatTile({
  label,
  value,
  delta,
  deltaLabel,
  upIsGood = true,
  note,
}: {
  label: string;
  value: string;
  delta?: number | null;
  deltaLabel?: string;
  upIsGood?: boolean;
  note?: string;
}) {
  const good = delta == null ? null : (delta >= 0) === upIsGood;
  return (
    <div className="rounded-2xl border border-hairline bg-surface p-4">
      <p className="text-xs text-ink-2">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-ink">{value}</p>
      {delta != null && (
        <p className={`mt-1 text-xs ${good ? "text-good-text" : "text-critical"}`}>
          <span aria-hidden>{delta >= 0 ? "▲" : "▼"}</span> {(Math.abs(delta) * 100).toFixed(1)}%{" "}
          <span className="text-ink-2">{deltaLabel}</span>
        </p>
      )}
      {note && <p className="mt-1 text-xs text-ink-2">{note}</p>}
    </div>
  );
}
