import type { ReactNode } from "react";
import { IconTable } from "./Icons";

export type TableView = { columns: string[]; rows: (string | number)[][] };

export type AccentTone = "indigo" | "cyan" | "emerald" | "violet" | "amber" | "rose";

const CARD_DOT: Record<AccentTone, string> = {
  indigo: "from-indigo-500 to-violet-500",
  cyan: "from-cyan-500 to-sky-500",
  emerald: "from-emerald-500 to-teal-500",
  violet: "from-violet-500 to-fuchsia-500",
  amber: "from-amber-500 to-orange-500",
  rose: "from-rose-500 to-pink-500",
};

const TILE_BAR: Record<AccentTone, string> = {
  indigo: "from-indigo-600 via-violet-500 to-sky-400",
  cyan: "from-cyan-500 via-sky-500 to-indigo-400",
  emerald: "from-emerald-500 via-teal-400 to-cyan-400",
  violet: "from-violet-600 via-purple-500 to-pink-400",
  amber: "from-amber-500 via-orange-500 to-rose-400",
  rose: "from-rose-500 via-pink-500 to-orange-400",
};

const TILE_ICON_BOX: Record<AccentTone, string> = {
  indigo: "bg-indigo-500/12 text-indigo-600 dark:bg-indigo-400/15 dark:text-indigo-300",
  cyan: "bg-cyan-500/12 text-cyan-600 dark:bg-cyan-400/15 dark:text-cyan-300",
  emerald: "bg-emerald-500/12 text-emerald-600 dark:bg-emerald-400/15 dark:text-emerald-300",
  violet: "bg-violet-500/12 text-violet-600 dark:bg-violet-400/15 dark:text-violet-300",
  amber: "bg-amber-500/14 text-amber-600 dark:bg-amber-400/15 dark:text-amber-300",
  rose: "bg-rose-500/12 text-rose-600 dark:bg-rose-400/15 dark:text-rose-300",
};

const TILE_GLOW: Record<AccentTone, string> = {
  indigo: "bg-indigo-500/10",
  cyan: "bg-cyan-500/10",
  emerald: "bg-emerald-500/10",
  violet: "bg-violet-500/10",
  amber: "bg-amber-500/10",
  rose: "bg-rose-500/10",
};

/** 차트 카드: 제목·부제 + 차트 + (선택) 표로 보기 */
export function ChartCard({
  title,
  subtitle,
  children,
  table,
  className = "",
  accent = "indigo",
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  table?: TableView;
  className?: string;
  accent?: AccentTone;
}) {
  return (
    <section className={`demo-card rounded-2xl border border-hairline/90 p-5 sm:p-6 ${className}`}>
      <header className="mb-4 flex items-start gap-2.5">
        <span
          aria-hidden
          className={`mt-1.5 h-4 w-1.5 shrink-0 rounded-full bg-gradient-to-b ${CARD_DOT[accent]}`}
        />
        <div className="min-w-0">
          <h2 className="text-[16px] font-bold tracking-tight text-ink">{title}</h2>
          {subtitle && <p className="mt-0.5 text-xs leading-relaxed text-ink-2">{subtitle}</p>}
        </div>
      </header>
      {children}
      {table && (
        <details className="group mt-4 text-sm">
          <summary className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-hairline bg-surface-2 px-3 py-1 text-xs font-medium text-ink-2 select-none transition-colors hover:border-accent/40 hover:text-accent">
            <IconTable className="size-3.5" />
            표로 보기
          </summary>
          <div className="mt-3 max-h-72 overflow-auto rounded-xl border border-hairline">
            <table className="tabular w-full text-xs">
              <thead className="sticky top-0 bg-surface-2 text-ink-2">
                <tr>
                  {table.columns.map((c, i) => (
                    <th key={c} className={`border-b border-hairline px-3 py-2 font-semibold ${i ? "text-right" : "text-left"}`}>
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.map((r, ri) => (
                  <tr key={ri} className="border-b border-hairline/60 transition-colors hover:bg-surface-2/80 last:border-0">
                    {r.map((v, i) => (
                      <td key={i} className={`px-3 py-2 ${i ? "text-right" : "text-left font-medium"} text-ink`}>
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
  accent = "indigo",
  icon,
}: {
  label: string;
  value: string;
  delta?: number | null;
  deltaLabel?: string;
  upIsGood?: boolean;
  note?: string;
  accent?: AccentTone;
  icon?: ReactNode;
}) {
  const good = delta == null ? null : (delta >= 0) === upIsGood;
  return (
    <div className="demo-card demo-card-hover relative flex h-full flex-col justify-between overflow-hidden rounded-2xl border border-hairline/90 p-5">
      <div aria-hidden className={`absolute inset-x-0 top-0 h-1 bg-gradient-to-r ${TILE_BAR[accent]}`} />
      <div aria-hidden className={`pointer-events-none absolute -top-8 -right-8 size-24 rounded-full blur-2xl ${TILE_GLOW[accent]}`} />

      <div className="relative">
        <div className="flex items-start justify-between gap-2">
          <p className="text-xs font-medium text-ink-2">{label}</p>
          {icon && (
            <span className={`flex size-8 shrink-0 items-center justify-center rounded-xl ${TILE_ICON_BOX[accent]}`}>
              {icon}
            </span>
          )}
        </div>
        <p className="tabular mt-2 text-2xl font-bold tracking-tight text-ink sm:text-[26px]">{value}</p>
      </div>

      <div className="relative mt-2.5 space-y-1">
        {delta != null && (
          <p className="flex flex-wrap items-center gap-1.5 text-xs">
            <span
              className={`tabular inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 font-semibold ${
                good
                  ? "bg-emerald-500/12 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300"
                  : "bg-rose-500/12 text-rose-700 dark:bg-rose-400/15 dark:text-rose-300"
              }`}
            >
              <span aria-hidden>{delta >= 0 ? "▲" : "▼"}</span> {(Math.abs(delta) * 100).toFixed(1)}%
            </span>
            {deltaLabel && <span className="text-ink-2">{deltaLabel}</span>}
          </p>
        )}
        {note && <p className="text-xs leading-relaxed text-ink-2">{note}</p>}
      </div>
    </div>
  );
}
