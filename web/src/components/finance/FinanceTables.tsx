import type { CardException, CardFeeRow, FixedCostRow, PaymentRow } from "@/lib/finance-data";
import { krw, mmdd, ym } from "@/lib/format";
import { STORES, STORE_NAME } from "@/lib/stores";

/* ------------------------------------------------------------------ 상태 배지 (색 + 아이콘 + 글자) */
const BADGE = {
  ok: { icon: "✓", label: "정상", cls: "text-good-text" },
  pending: { icon: "◷", label: "입금 대기", cls: "text-ink-2" },
  missing: { icon: "▲", label: "누락", cls: "text-critical" },
  late: { icon: "●", label: "지연", cls: "text-serious" },
  amount_mismatch: { icon: "▲", label: "금액 차이", cls: "text-critical" },
  fee_mismatch: { icon: "●", label: "수수료 차이", cls: "text-serious" },
} as const;
type BadgeKey = keyof typeof BADGE;

export function StatusBadge({ s, n }: { s: BadgeKey; n?: number }) {
  const b = BADGE[s];
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap text-xs ${b.cls}`}>
      <span aria-hidden>{b.icon}</span>
      {b.label}
      {n != null && <b className="tabular font-medium">{n}</b>}
    </span>
  );
}

/* ------------------------------------------------------------------ 카드 대사 현황 (지점 × 카드사) */
export function CardStatusMatrix({ rows, since }: { rows: CardFeeRow[]; since: string }) {
  const recent = rows.filter((r) => r.month >= since);
  const companies = [...new Map(recent.map((r) => [r.card_company, r.card_company_name])).entries()];
  const cell = (store: string, cc: string) => {
    const rs = recent.filter((r) => r.store_code === store && r.card_company === cc);
    const sum = (k: keyof CardFeeRow) => rs.reduce((s, r) => s + Number(r[k]), 0);
    return {
      ok: sum("n_ok"),
      pending: sum("n_pending"),
      missing: sum("n_missing"),
      late: sum("n_late"),
      amount_mismatch: sum("n_amount_mismatch"),
      fee_mismatch: sum("n_fee_mismatch"),
    };
  };

  return (
    <div className="overflow-x-auto">
      <table className="tabular w-full min-w-[640px] text-sm">
        <thead className="text-xs text-ink-2">
          <tr className="border-b border-hairline">
            <th className="py-2 pr-3 text-left font-medium">카드사</th>
            {STORES.map((s) => (
              <th key={s.code} className="px-2 py-2 text-left font-medium">
                <span className="inline-flex items-center gap-1.5">
                  <span aria-hidden className="size-2 rounded-full" style={{ background: `var(--series-${s.slot + 1})` }} />
                  {s.name}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {companies.map(([cc, name]) => (
            <tr key={cc} className="border-b border-hairline/60 align-top">
              <td className="py-2 pr-3 text-ink">{name}</td>
              {STORES.map((s) => {
                const c = cell(s.code, cc);
                const issues = (["missing", "amount_mismatch", "late", "fee_mismatch"] as const).filter((k) => c[k] > 0);
                return (
                  <td key={s.code} className="px-2 py-2">
                    {issues.length === 0 ? (
                      <StatusBadge s="ok" />
                    ) : (
                      <span className="flex flex-col gap-0.5">
                        {issues.map((k) => (
                          <StatusBadge key={k} s={k} n={c[k]} />
                        ))}
                      </span>
                    )}
                    {c.pending > 0 && (
                      <span className="mt-0.5 block">
                        <StatusBadge s="pending" n={c.pending} />
                      </span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** 건별 예외 (누락·지연·금액 차이) + 수수료 차이 요약 */
export function CardExceptionList({ exceptions, feeRows }: { exceptions: CardException[]; feeRows: CardFeeRow[] }) {
  // 수수료 차이: 지점·카드사별로 기간과 초과액 합산
  const fee = new Map<string, { store: string; name: string; from: string; to: string; n: number; excess: number }>();
  for (const r of feeRows) {
    if (r.n_fee_mismatch === 0) continue;
    const k = r.store_code + r.card_company;
    const cur = fee.get(k) ?? { store: r.store_code, name: r.card_company_name, from: r.month, to: r.month, n: 0, excess: 0 };
    cur.from = r.month < cur.from ? r.month : cur.from;
    cur.to = r.month > cur.to ? r.month : cur.to;
    cur.n += r.n_fee_mismatch;
    cur.excess += r.fee_excess;
    fee.set(k, cur);
  }
  const items = [
    ...[...fee.values()].map((f) => ({
      key: "fee" + f.store + f.name,
      s: "fee_mismatch" as const,
      what: `${STORE_NAME[f.store]} ${f.name}`,
      detail: `${ym(f.from)}~${ym(f.to)} 승인분 ${f.n}일 · 계약 수수료율보다 높게 공제`,
      amount: f.excess,
      amountLabel: "초과 공제",
    })),
    ...exceptions.map((e) => ({
      key: e.store_code + e.approval_date + e.card_company_name,
      s: e.status,
      what: `${STORE_NAME[e.store_code]} ${e.card_company_name} ${mmdd(e.approval_date)} 승인분`,
      detail:
        e.status === "missing"
          ? `입금 예정일 ${e.expected_deposit_date} 경과 · 정산 내역 없음`
          : e.status === "late"
            ? `예정 ${e.expected_deposit_date} → 실제 ${e.deposit_date}`
            : `승인액과 정산 매출액 불일치`,
      amount: e.net_amount,
      amountLabel: "승인액",
    })),
  ];

  if (items.length === 0) {
    return (
      <p className="text-sm text-ink-2">
        <span aria-hidden className="text-good-text">✓</span> 처리할 카드 정산 예외가 없습니다.
      </p>
    );
  }
  return (
    <ul className="divide-y divide-hairline">
      {items.map((i) => (
        <li key={i.key} className="flex items-start gap-3 py-2.5">
          <span className="w-20 shrink-0 pt-0.5">
            <StatusBadge s={i.s} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm text-ink">{i.what}</p>
            <p className="text-xs text-ink-2">{i.detail}</p>
          </div>
          <div className="shrink-0 text-right">
            <p className="tabular text-sm font-medium text-ink">{krw(i.amount)}</p>
            <p className="text-[11px] text-ink-2">{i.amountLabel}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}

/* ------------------------------------------------------------------ 지급 예정 목록 */
const KIND_LABEL = { vendor: "매입 대금", fixed: "고정비", payroll: "급여·보험" } as const;

export function PaymentList({ rows }: { rows: PaymentRow[] }) {
  const byDate = new Map<string, PaymentRow[]>();
  for (const r of rows) byDate.set(r.pay_date, [...(byDate.get(r.pay_date) ?? []), r]);
  return (
    <div className="max-h-[420px] overflow-auto">
      <table className="tabular w-full text-sm">
        <thead className="sticky top-0 bg-surface text-xs text-ink-2">
          <tr className="border-b border-hairline">
            <th className="py-1.5 text-left font-medium">지급일</th>
            <th className="py-1.5 text-left font-medium">구분</th>
            <th className="py-1.5 text-left font-medium">지급처</th>
            <th className="py-1.5 text-right font-medium">금액</th>
          </tr>
        </thead>
        <tbody>
          {[...byDate.entries()].map(([date, list]) =>
            list
              .sort((a, b) => b.amount - a.amount)
              .map((r, i) => (
                <tr key={date + r.kind + r.store_code + r.payee} className={`border-b border-hairline/60 ${i === 0 ? "border-t border-t-hairline" : ""}`}>
                  <td className="py-1.5 pr-2 align-top whitespace-nowrap text-ink">{i === 0 ? `${mmdd(date)} (${"일월화수목금토"[new Date(date + "T00:00:00").getDay()]})` : ""}</td>
                  <td className="py-1.5 pr-2 whitespace-nowrap text-xs text-ink-2">
                    {KIND_LABEL[r.kind]}
                    {r.is_estimate && " · 예상"}
                  </td>
                  <td className="py-1.5 pr-2 text-ink">
                    {r.payee}
                    <span className="text-xs text-ink-2">
                      {" "}
                      · {STORE_NAME[r.store_code] ?? r.store_code}
                      {r.kind === "vendor" && ` · 계산서 ${r.doc_count}건`}
                    </span>
                  </td>
                  <td className="py-1.5 text-right whitespace-nowrap text-ink">{krw(r.amount)}</td>
                </tr>
              )),
          )}
        </tbody>
      </table>
    </div>
  );
}

/* ------------------------------------------------------------------ 고정비 체크 매트릭스 */
export function FixedCostMatrix({ rows, months }: { rows: FixedCostRow[]; months: string[] }) {
  const items = [...new Map(rows.map((r) => [r.fixed_cost_id, r])).values()].sort(
    (a, b) => storeOrder(a.store_code) - storeOrder(b.store_code) || b.base_amount - a.base_amount,
  );
  const get = (id: number, m: string) => rows.find((r) => r.fixed_cost_id === id && r.month === m);

  return (
    <div className="overflow-x-auto">
      <table className="tabular w-full min-w-[900px] text-xs">
        <thead className="text-ink-2">
          <tr className="border-b border-hairline">
            <th className="sticky left-0 bg-surface py-2 pr-3 text-left font-medium">항목</th>
            {months.map((m) => (
              <th key={m} className="px-1.5 py-2 text-right font-medium">
                {ym(m)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((it, idx) => {
            const newStore = idx === 0 || items[idx - 1].store_code !== it.store_code;
            return (
              <tr key={it.fixed_cost_id} className={`border-b border-hairline/60 ${newStore && idx ? "border-t-2 border-t-hairline" : ""}`}>
                <td className="sticky left-0 bg-surface py-1.5 pr-3 whitespace-nowrap text-ink">
                  <span className="text-ink-2">{STORE_NAME[it.store_code]} · </span>
                  {it.name}
                </td>
                {months.map((m) => {
                  const c = get(it.fixed_cost_id, m);
                  if (!c)
                    return (
                      <td key={m} className="px-1.5 py-1.5 text-right text-ink-2">
                        {m === months[months.length - 1] ? "예정" : "–"}
                      </td>
                    );
                  const bad = !!c.is_abnormal;
                  return (
                    <td
                      key={m}
                      title={c.yoy_ratio != null ? `전년 동월 대비 ${(c.yoy_ratio * 100).toFixed(0)}%` : undefined}
                      className={`px-1.5 py-1.5 text-right whitespace-nowrap ${bad ? "bg-critical/10 font-medium text-critical" : "text-ink"}`}
                    >
                      {bad && <span aria-label="이상">▲ </span>}
                      {krw(c.paid_amount)}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
const storeOrder = (s: string) => (s === "HQ" ? 9 : STORES.findIndex((x) => x.code === s));
