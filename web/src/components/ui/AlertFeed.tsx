import type { Alert } from "@/lib/dashboard-data";
import { krw } from "@/lib/format";
import { STORE_NAME } from "@/lib/stores";

const SEV = {
  high: {
    label: "긴급",
    icon: "▲",
    cls: "text-rose-700 dark:text-rose-300",
    pill: "bg-rose-500/15 text-rose-700 ring-1 ring-rose-500/25 dark:bg-rose-500/20 dark:text-rose-300",
    row: "border-rose-200/80 bg-rose-50/45 hover:bg-rose-50/80 dark:border-rose-500/20 dark:bg-rose-950/20 dark:hover:bg-rose-950/35",
    dot: "bg-rose-500",
  },
  medium: {
    label: "주의",
    icon: "●",
    cls: "text-amber-700 dark:text-amber-300",
    pill: "bg-amber-500/15 text-amber-800 ring-1 ring-amber-500/25 dark:bg-amber-500/20 dark:text-amber-300",
    row: "border-amber-200/80 bg-amber-50/40 hover:bg-amber-50/75 dark:border-amber-500/20 dark:bg-amber-950/15 dark:hover:bg-amber-950/30",
    dot: "bg-amber-500",
  },
  low: {
    label: "참고",
    icon: "○",
    cls: "text-sky-700 dark:text-sky-300",
    pill: "bg-sky-500/12 text-sky-700 ring-1 ring-sky-500/25 dark:bg-sky-500/20 dark:text-sky-300",
    row: "border-hairline bg-surface-2/70 hover:bg-surface-2",
    dot: "bg-sky-500",
  },
} as const;

/** 경보 피드 — 상태색은 아이콘 + 라벨과 함께만 사용 */
export function AlertFeed({ alerts }: { alerts: Alert[] }) {
  const order = { high: 0, medium: 1, low: 2 };
  const list = [...alerts].sort((a, b) => order[a.severity] - order[b.severity] || b.event_date.localeCompare(a.event_date));
  if (!list.length) {
    return (
      <p className="rounded-xl border border-emerald-200/80 bg-emerald-50/60 px-4 py-3 text-sm font-medium text-emerald-700 dark:border-emerald-500/25 dark:bg-emerald-950/30 dark:text-emerald-300">
        ✓ 현재 경보가 없습니다.
      </p>
    );
  }
  return (
    <ul className="space-y-2">
      {list.map((a, i) => {
        const s = SEV[a.severity];
        return (
          <li key={i} className={`flex items-start gap-3 rounded-xl border px-3.5 py-3 transition-colors ${s.row}`}>
            <span className={`mt-0.5 inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${s.pill}`}>
              <span aria-hidden className={`size-1.5 rounded-full ${s.dot}`} />
              {s.label}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-ink">{a.title}</p>
              <p className="mt-0.5 text-xs text-ink-2">
                <span className="font-medium text-ink/80">{a.store_code ? STORE_NAME[a.store_code] ?? a.store_code : "전사"}</span> · {a.event_date} ·{" "}
                {humanizeDetail(a.detail)}
              </p>
            </div>
            <span className="tabular shrink-0 rounded-lg bg-surface/80 px-2.5 py-1 text-sm font-bold text-ink ring-1 ring-hairline/80">
              {krw(a.amount)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** SQL이 만든 설명 속 원 단위 숫자(5자리 이상)를 "648만"처럼 읽기 쉽게 */
function humanizeDetail(detail: string | null): string {
  return (detail ?? "").replace(/\d{5,}/g, (m) => krw(Number(m)));
}
