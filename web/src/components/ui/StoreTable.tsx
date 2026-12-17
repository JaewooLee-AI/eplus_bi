import type { PnlRow } from "@/lib/dashboard-data";
import { krw, pct, signedPct } from "@/lib/format";
import { STORES } from "@/lib/stores";

/** 지점 실적 비교 (올해 완료월 누적 vs 전년 동기) */
export function StoreTable({ pnl, months }: { pnl: PnlRow[]; months: string[] }) {
  const cur = new Set(months);
  const ly = new Set(months.map((m) => `${Number(m.slice(0, 4)) - 1}${m.slice(4)}`));
  const sum = (rows: PnlRow[], k: keyof PnlRow) => rows.reduce((s, r) => s + Number(r[k]), 0);

  const rows = STORES.map((s) => {
    const c = pnl.filter((r) => r.store_code === s.code && cur.has(r.month));
    const l = pnl.filter((r) => r.store_code === s.code && ly.has(r.month));
    const sales = sum(c, "sales");
    const lySales = sum(l, "sales");
    const op = sum(c, "operating_profit");
    const lyOp = sum(l, "operating_profit");
    return {
      ...s,
      sales,
      yoy: lySales ? sales / lySales - 1 : null,
      cogsRate: sales ? sum(c, "cogs") / sales : null,
      op,
      margin: sales ? op / sales : null,
      lyMargin: lySales ? lyOp / lySales : null,
    };
  });
  const period = months.length ? `${Number(months[0].slice(5, 7))}~${Number(months[months.length - 1].slice(5, 7))}월` : "";

  return (
    <div className="overflow-x-auto rounded-xl border border-hairline">
      <table className="tabular w-full min-w-[540px] text-sm">
        <thead className="bg-surface-2 text-xs text-ink-2">
          <tr className="border-b border-hairline">
            <th className="px-4 py-2.5 text-left font-semibold">지점 ({period})</th>
            <th className="px-3 py-2.5 text-right font-semibold">매출</th>
            <th className="px-3 py-2.5 text-right font-semibold">전년비</th>
            <th className="px-3 py-2.5 text-right font-semibold">원가율</th>
            <th className="px-3 py-2.5 text-right font-semibold">영업이익</th>
            <th className="px-4 py-2.5 text-right font-semibold">이익률 (전년)</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.code} className="border-b border-hairline/70 transition-colors hover:bg-surface-2/75 last:border-0">
              <td className="px-4 py-3 text-left font-semibold text-ink">
                <span className="inline-flex items-center gap-2">
                  <span
                    className="inline-block size-2.5 rounded-full ring-2 ring-surface"
                    style={{ background: `var(--series-${r.slot + 1})` }}
                  />
                  {r.name}
                </span>
              </td>
              <td className="px-3 py-3 text-right font-semibold text-ink">{krw(r.sales)}</td>
              <td className="px-3 py-3 text-right">
                {r.yoy == null ? (
                  <span className="text-ink-2">–</span>
                ) : (
                  <span
                    className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${
                      r.yoy < 0
                        ? "bg-rose-500/12 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300"
                        : "bg-emerald-500/12 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300"
                    }`}
                  >
                    {signedPct(r.yoy)}
                  </span>
                )}
              </td>
              <td className="px-3 py-3 text-right text-ink-2">{pct(r.cogsRate)}</td>
              <td className="px-3 py-3 text-right font-semibold text-indigo-600 dark:text-indigo-300">{krw(r.op)}</td>
              <td className="px-4 py-3 text-right font-medium text-ink">
                {pct(r.margin)}{" "}
                <span className="text-xs text-ink-2">({pct(r.lyMargin)})</span>
                {r.margin != null && r.lyMargin != null && r.margin < r.lyMargin - 0.005 && (
                  <span
                    className="ml-1.5 inline-flex rounded-full bg-rose-500/12 px-1.5 py-0.5 text-[10px] font-bold text-rose-600 dark:text-rose-300"
                    aria-label="전년 대비 하락"
                  >
                    ▼
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
