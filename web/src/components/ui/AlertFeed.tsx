import type { Alert } from "@/lib/dashboard-data";
import { krw } from "@/lib/format";
import { STORE_NAME } from "@/lib/stores";

const SEV = {
  high: { label: "긴급", icon: "▲", cls: "text-critical", dot: "bg-critical" },
  medium: { label: "주의", icon: "●", cls: "text-ink", dot: "bg-serious" },
  low: { label: "참고", icon: "○", cls: "text-ink-2", dot: "bg-warning" },
} as const;

/** 경보 피드 — 상태색은 아이콘 + 라벨과 함께만 사용 */
export function AlertFeed({ alerts }: { alerts: Alert[] }) {
  const order = { high: 0, medium: 1, low: 2 };
  const list = [...alerts].sort((a, b) => order[a.severity] - order[b.severity] || b.event_date.localeCompare(a.event_date));
  if (!list.length) return <p className="text-sm text-ink-2">현재 경보가 없습니다.</p>;
  return (
    <ul className="divide-y divide-hairline">
      {list.map((a, i) => {
        const s = SEV[a.severity];
        return (
          <li key={i} className="flex items-start gap-3 py-2.5">
            <span className={`mt-0.5 inline-flex min-w-11 items-center gap-1 text-xs font-medium ${s.cls}`}>
              <span aria-hidden className={`size-2 rounded-full ${s.dot}`} />
              {s.label}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm text-ink">{a.title}</p>
              <p className="mt-0.5 text-xs text-ink-2">
                {a.store_code ? STORE_NAME[a.store_code] ?? a.store_code : "전사"} · {a.event_date} · {humanizeDetail(a.detail)}
              </p>
            </div>
            <span className="tabular shrink-0 text-sm text-ink">{krw(a.amount)}</span>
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
