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
    <div className="overflow-x-auto">
      <table className="tabular w-full min-w-[520px] text-sm">
        <thead className="text-xs text-ink-2">
          <tr className="border-b border-hairline">
            <th className="py-2 text-left font-medium">지점 ({period})</th>
            <th className="py-2 text-right font-medium">매출</th>
            <th className="py-2 text-right font-medium">전년비</th>
            <th className="py-2 text-right font-medium">원가율</th>
            <th className="py-2 text-right font-medium">영업이익</th>
            <th className="py-2 text-right font-medium">이익률 (전년)</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.code} className="border-b border-hairline/60">
              <td className="py-2.5 text-left text-ink">
                <span className="mr-2 inline-block size-2.5 rounded-sm align-middle" style={{ background: `var(--series-${r.slot + 1})` }} />
                {r.name}
              </td>
              <td className="py-2.5 text-right text-ink">{krw(r.sales)}</td>
              <td className={`py-2.5 text-right ${r.yoy != null && r.yoy < 0 ? "text-critical" : "text-ink"}`}>{signedPct(r.yoy)}</td>
              <td className="py-2.5 text-right text-ink">{pct(r.cogsRate)}</td>
              <td className="py-2.5 text-right text-ink">{krw(r.op)}</td>
              <td className="py-2.5 text-right text-ink">
                {pct(r.margin)}{" "}
                <span className="text-xs text-ink-2">({pct(r.lyMargin)})</span>
                {r.margin != null && r.lyMargin != null && r.margin < r.lyMargin - 0.005 && (
                  <span className="ml-1 text-xs text-critical" aria-label="전년 대비 하락">▼</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
