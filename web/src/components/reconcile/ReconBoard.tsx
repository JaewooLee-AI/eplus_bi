"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { setReconStatus, type ReconStatus } from "@/app/reconcile/actions";
import { STORE_NAME } from "@/lib/stores";

export type ReconItem = {
  item_key: string;
  source: string;
  store_code: string | null;
  event_date: string;
  title: string;
  detail: string;
  expected: number;
  actual: number;
  diff: number;
  status: ReconStatus;
  memo: string | null;
  by: string | null;
  at: string;
};
export type AutoResolved = {
  item_key: string;
  source: string;
  store_code: string | null;
  status: string;
  memo: string | null;
  title: string;
  detail: string;
  event_date: string;
  by: string | null;
  at: string;
};
export type LogRow = { id: number; what: string; status: string; memo: string | null; by: string | null; at: string };

const SOURCES: { code: string; label: string; hint: string }[] = [
  { code: "card_settle", label: "카드 정산", hint: "카드 승인 ↔ 카드사 정산내역 (최근 90일)" },
  { code: "card_deposit", label: "카드 입금", hint: "카드사 정산내역 ↔ 통장 입금 (최근 90일)" },
  { code: "receipt", label: "현금·지역화폐·배달", hint: "POS 결제수단 ↔ 통장 입금, 주 단위 5% 넘는 차이 (최근 26주)" },
  { code: "vendor_pay", label: "매입 대금", hint: "세금계산서 지급 예정 ↔ 통장 출금 (최근 120일)" },
  { code: "duplicate", label: "중복 지급", hint: "같은 날·거래처·금액 출금 2회 이상 (최근 180일)" },
  { code: "fixed_cost", label: "고정비", hint: "전년 같은 달의 1.5배 넘는 고정비 (최근 12개월)" },
];
const SOURCE_LABEL = Object.fromEntries(SOURCES.map((s) => [s.code, s.label]));
const STATUS: Record<string, { icon: string; label: string }> = {
  open: { icon: "○", label: "미처리" },
  in_progress: { icon: "◐", label: "처리 중" },
  resolved: { icon: "✓", label: "해결" },
  accepted: { icon: "—", label: "예외 인정" },
};
type StatusFilter = "todo" | "open" | "in_progress" | "done" | "all";
const PAGE = 100;
const n = (v: number) => v.toLocaleString("ko-KR");
const signed = (v: number) => (v > 0 ? "+" : "") + n(v);
const field = "h-9 rounded-md border border-hairline bg-surface px-2.5 text-sm text-ink outline-none focus:border-accent";

export function ReconBoard({ items: serverItems, autoResolved, log, canEdit }: { items: ReconItem[]; autoResolved: AutoResolved[]; log: LogRow[]; canEdit: boolean }) {
  // 저장 직후 화면에 바로 반영 (서버 새로고침은 뷰 계산 때문에 몇 초 걸림)
  const [over, setOver] = useState<Map<string, Partial<ReconItem>>>(new Map());
  const items = useMemo(() => serverItems.map((i) => (over.has(i.item_key) ? { ...i, ...over.get(i.item_key) } : i)), [serverItems, over]);
  const [source, setSource] = useState<string>("all");
  const [store, setStore] = useState<string>("all");
  const [status, setStatus] = useState<StatusFilter>("todo");
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [memo, setMemo] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();

  const todo = items.filter((i) => i.status === "open" || i.status === "in_progress");
  const stores = [...new Set(items.map((i) => i.store_code).filter(Boolean))].sort() as string[];
  const countBySource = (code: string) => todo.filter((i) => i.source === code).length;

  const filtered = useMemo(() => {
    const qq = q.trim().toLowerCase();
    return items
      .filter((i) => source === "all" || i.source === source)
      .filter((i) => store === "all" || i.store_code === store)
      .filter((i) =>
        status === "all"
          ? true
          : status === "todo"
            ? i.status === "open" || i.status === "in_progress"
            : status === "done"
              ? i.status === "resolved" || i.status === "accepted"
              : i.status === status,
      )
      .filter((i) => !qq || `${i.title} ${i.detail} ${i.memo ?? ""}`.toLowerCase().includes(qq));
  }, [items, source, store, status, q]);
  const shown = filtered.slice(0, limit);
  const selItems = items.filter((i) => selected.has(i.item_key));
  const allShownSelected = shown.length > 0 && shown.every((i) => selected.has(i.item_key));

  const toggle = (k: string) =>
    setSelected((s) => {
      const x = new Set(s);
      if (x.has(k)) x.delete(k);
      else x.add(k);
      return x;
    });
  const apply = (st: ReconStatus) =>
    start(async () => {
      const r = await setReconStatus(
        selItems.map((i) => ({
          item_key: i.item_key,
          source: i.source,
          store_code: i.store_code,
          snapshot: { title: i.title, detail: i.detail, event_date: i.event_date, diff: i.diff },
        })),
        st,
        memo,
      );
      setMsg(r);
      if (r.ok) {
        const now = new Intl.DateTimeFormat("ko-KR", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
        setOver((o) => {
          const x = new Map(o);
          for (const i of selItems)
            x.set(i.item_key, st === "open" ? { status: "open", memo: null, by: null, at: "" } : { status: st, memo: memo.trim() || i.memo, by: "방금 저장", at: now });
          return x;
        });
        setSelected(new Set());
        setMemo("");
        setTimeout(() => router.refresh(), 0); // 이 전환(pending) 밖에서 새로고침
      }
    });

  const openDiff = todo.reduce((s, i) => s + Math.abs(i.diff), 0);
  const inProgress = items.filter((i) => i.status === "in_progress").length;
  const done = items.filter((i) => i.status === "resolved" || i.status === "accepted").length;

  return (
    <>
      <section className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="할 일 (미처리 + 처리 중)" value={`${n(todo.length)}건`} note={`차이 금액 합계 ${n(openDiff)}원 (절댓값)`} />
        <Tile label="처리 중" value={`${n(inProgress)}건`} note="확인을 시작했지만 끝나지 않은 건" />
        <Tile label="처리 완료 (아직 목록에 남은 건)" value={`${n(done)}건`} note="해결·예외 인정" />
        <Tile label="자동 해소" value={`${n(autoResolved.length)}건`} note="처리 기록이 있고 지금은 차이가 사라진 건" />
      </section>

      <nav aria-label="대사 종류" className="mt-4 flex flex-wrap gap-1.5 text-sm">
        <Chip active={source === "all"} onClick={() => setSource("all")} label="전체" count={todo.length} />
        {SOURCES.map((s) => (
          <Chip key={s.code} active={source === s.code} onClick={() => setSource(s.code)} label={s.label} count={countBySource(s.code)} title={s.hint} />
        ))}
      </nav>
      {source !== "all" && <p className="mt-1.5 text-xs text-ink-2">{SOURCES.find((s) => s.code === source)?.hint}</p>}

      <section className="mt-3 rounded-2xl border border-hairline bg-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-xs text-ink-2">
            상태
            <select value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)} className={field}>
              <option value="todo">할 일 (미처리 + 처리 중)</option>
              <option value="open">미처리</option>
              <option value="in_progress">처리 중</option>
              <option value="done">처리 완료</option>
              <option value="all">전체</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-ink-2">
            지점
            <select value={store} onChange={(e) => setStore(e.target.value)} className={field}>
              <option value="all">전체 지점</option>
              {stores.map((s) => (
                <option key={s} value={s}>
                  {STORE_NAME[s] ?? s}
                </option>
              ))}
            </select>
          </label>
          <label className="flex min-w-48 flex-1 flex-col gap-1 text-xs text-ink-2">
            찾기
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="카드사·거래처·메모" className={field} />
          </label>
          <p className="ml-auto text-xs text-ink-2">
            {n(filtered.length)}건{filtered.length > shown.length ? ` 중 ${n(shown.length)}건 표시` : ""}
          </p>
        </div>

        {msg && (
          <p role={msg.ok ? "status" : "alert"} className={`mt-3 text-sm ${msg.ok ? "text-ink" : "text-critical"}`}>
            <span aria-hidden className="mr-1">{msg.ok ? "✓" : "⚠"}</span>
            {msg.message}
          </p>
        )}

        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[880px] text-sm">
            <thead className="text-left text-xs text-ink-2">
              <tr className="border-b border-hairline">
                {canEdit && (
                  <th className="w-8 py-2">
                    <input
                      type="checkbox"
                      aria-label="보이는 항목 모두 선택"
                      checked={allShownSelected}
                      onChange={() =>
                        setSelected((s) => {
                          const x = new Set(s);
                          for (const i of shown) {
                            if (allShownSelected) x.delete(i.item_key);
                            else x.add(i.item_key);
                          }
                          return x;
                        })
                      }
                    />
                  </th>
                )}
                <th className="py-2 pr-3 font-medium">발생일</th>
                <th className="py-2 pr-3 font-medium">지점</th>
                <th className="py-2 pr-3 font-medium">내용</th>
                <th className="py-2 pr-3 text-right font-medium">기준</th>
                <th className="py-2 pr-3 text-right font-medium">실제</th>
                <th className="py-2 pr-3 text-right font-medium">차이</th>
                <th className="py-2 pr-3 font-medium">상태 · 메모</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((i) => (
                <tr
                  key={i.item_key}
                  className={`border-b border-hairline align-top last:border-0 ${selected.has(i.item_key) ? "bg-page" : ""}`}
                  onClick={canEdit ? () => toggle(i.item_key) : undefined}
                >
                  {canEdit && (
                    <td className="py-2">
                      <input
                        type="checkbox"
                        aria-label={`${i.title} 선택`}
                        checked={selected.has(i.item_key)}
                        onChange={() => toggle(i.item_key)}
                        onClick={(e) => e.stopPropagation()}
                      />
                    </td>
                  )}
                  <td className="py-2 pr-3 whitespace-nowrap tabular-nums text-ink-2">{i.event_date}</td>
                  <td className="py-2 pr-3 whitespace-nowrap">{i.store_code ? STORE_NAME[i.store_code] ?? i.store_code : "—"}</td>
                  <td className="py-2 pr-3">
                    <span className="font-medium">{i.title}</span>
                    <span className="ml-1.5 rounded bg-page px-1.5 py-0.5 text-[11px] text-ink-2">{SOURCE_LABEL[i.source] ?? i.source}</span>
                    <p className="mt-0.5 text-xs text-ink-2">{i.detail}</p>
                  </td>
                  <td className="py-2 pr-3 text-right tabular-nums text-ink-2">{n(i.expected)}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{n(i.actual)}</td>
                  <td className="py-2 pr-3 text-right font-medium tabular-nums">{i.diff ? signed(i.diff) : "—"}</td>
                  <td className="py-2 pr-3 text-xs">
                    <span className="whitespace-nowrap">
                      <span aria-hidden className="mr-1">{STATUS[i.status]?.icon}</span>
                      {STATUS[i.status]?.label ?? i.status}
                    </span>
                    {i.memo && <p className="mt-0.5 max-w-64 text-ink">{i.memo}</p>}
                    {i.by && <p className="mt-0.5 text-ink-2">{`${i.by} · ${i.at}`}</p>}
                  </td>
                </tr>
              ))}
              {shown.length === 0 && (
                <tr>
                  <td colSpan={canEdit ? 8 : 7} className="py-8 text-center text-sm text-ink-2">
                    조건에 맞는 건이 없습니다.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {filtered.length > shown.length && (
          <button onClick={() => setLimit((l) => l + PAGE)} className="mt-3 h-9 rounded-md border border-hairline px-3 text-sm text-ink">
            {n(Math.min(PAGE, filtered.length - shown.length))}건 더 보기
          </button>
        )}

        {canEdit && selItems.length > 0 && (
          <div className="sticky bottom-3 mt-4 rounded-xl border border-hairline bg-surface p-3 shadow-sm">
            <p className="text-sm">
              <b className="font-semibold">{n(selItems.length)}건</b> 선택 · 차이 합계 {signed(selItems.reduce((s, i) => s + i.diff, 0))}원
              <button onClick={() => setSelected(new Set())} className="ml-2 text-xs text-ink-2 underline">
                선택 해제
              </button>
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input
                value={memo}
                onChange={(e) => setMemo(e.target.value)}
                maxLength={500}
                placeholder="메모 (예: 카드사 문의 — 1/5 재정산 예정 / 예외 인정은 사유 필수)"
                className={`${field} min-w-64 flex-1`}
              />
              <Act disabled={pending} onClick={() => apply("in_progress")} label="◐ 처리 중" />
              <Act disabled={pending} onClick={() => apply("resolved")} label="✓ 해결" />
              <Act disabled={pending || !memo.trim()} onClick={() => apply("accepted")} label="— 예외 인정" title="사유(메모)를 적어야 합니다" />
              <Act disabled={pending} onClick={() => apply("open")} label="○ 미처리로" subtle />
            </div>
          </div>
        )}
        {!canEdit && <p className="mt-3 text-xs text-ink-2">분석가 역할은 조회만 할 수 있습니다. 처리 상태는 경영관리·경리가 바꿉니다.</p>}
      </section>

      <section className="mt-4 grid gap-4 lg:grid-cols-2">
        <details className="rounded-2xl border border-hairline bg-surface p-4 text-sm">
          <summary className="cursor-pointer font-semibold">자동 해소된 건 ({n(autoResolved.length)})</summary>
          <p className="mt-1 text-xs text-ink-2">처리 기록을 남긴 뒤, 데이터가 들어와 차이가 사라진 건입니다.</p>
          <ul className="mt-2 max-h-80 space-y-2 overflow-y-auto">
            {autoResolved.map((a) => (
              <li key={a.item_key} className="border-b border-hairline pb-2 last:border-0">
                <p>
                  <span className="text-ink-2 tabular-nums">{a.event_date}</span> {a.store_code ? STORE_NAME[a.store_code] : ""}{" "}
                  <b className="font-medium">{a.title}</b>
                </p>
                <p className="text-xs text-ink-2">{a.detail}</p>
                <p className="text-xs text-ink-2">
                  마지막 상태: {STATUS[a.status]?.label ?? a.status}
                  {a.memo ? ` · ${a.memo}` : ""} · {a.by} {a.at}
                </p>
              </li>
            ))}
            {autoResolved.length === 0 && <li className="text-xs text-ink-2">없음</li>}
          </ul>
        </details>
        <details className="rounded-2xl border border-hairline bg-surface p-4 text-sm">
          <summary className="cursor-pointer font-semibold">최근 처리 이력 ({n(log.length)})</summary>
          <ul className="mt-2 max-h-80 space-y-2 overflow-y-auto">
            {log.map((l) => (
              <li key={l.id} className="border-b border-hairline pb-2 text-xs last:border-0">
                <p>
                  <span className="tabular-nums text-ink-2">{l.at}</span> {l.by} → <b className="font-medium">{STATUS[l.status]?.label ?? l.status}</b>
                </p>
                <p className="text-ink-2">{l.what}</p>
                {l.memo && <p>{l.memo}</p>}
              </li>
            ))}
            {log.length === 0 && <li className="text-xs text-ink-2">아직 없음</li>}
          </ul>
        </details>
      </section>
    </>
  );
}

function Tile({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="rounded-2xl border border-hairline bg-surface p-4">
      <p className="text-xs text-ink-2">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-ink">{value}</p>
      <p className="mt-1 text-xs text-ink-2">{note}</p>
    </div>
  );
}

function Chip({ active, onClick, label, count, title }: { active: boolean; onClick: () => void; label: string; count: number; title?: string }) {
  return (
    <button
      onClick={onClick}
      title={title}
      aria-pressed={active}
      className={`rounded-md px-3 py-1.5 ${active ? "bg-ink font-medium text-surface" : "border border-hairline bg-surface text-ink-2 hover:text-ink"}`}
    >
      {label} <span className="tabular-nums">{n(count)}</span>
    </button>
  );
}

function Act({ onClick, label, disabled, subtle, title }: { onClick: () => void; label: string; disabled?: boolean; subtle?: boolean; title?: string }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={`h-9 rounded-md px-3 text-sm whitespace-nowrap disabled:opacity-50 ${subtle ? "text-ink-2" : "border border-hairline bg-surface text-ink"}`}
    >
      {label}
    </button>
  );
}
