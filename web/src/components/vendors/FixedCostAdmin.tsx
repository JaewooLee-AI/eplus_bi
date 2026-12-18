"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { saveFixedCost, setFixedCostActive, type FixedCostInput, type FixedCostResult } from "@/app/fixed-costs/actions";

export type FcRow = {
  id: number;
  store_code: string;
  account_id: number;
  name: string;
  category_code: string;
  counterparty: string;
  amount: number;
  pay_day: number;
  is_variable: boolean;
  is_active: boolean;
  note: string;
};
export type Account = { id: number; store_code: string; alias: string; purpose: string };
export type Category = { code: string; name: string; grp: string };
export type PaidMonth = { id: number; month: string; amount: number; yoy: number | null; abnormal: boolean };
export type FcCandidate = {
  account_id: number;
  counterparty: string;
  store_code: string;
  account_alias: string;
  months: number;
  tx_count: number;
  avg_amount: number;
  min_amount: number;
  max_amount: number;
  last_amount: number;
  usual_day: number;
  category_code: string | null;
  last_date: string;
};
export type Rule = { pattern: string; category_code: string };
export type FcLog = {
  id: number;
  item: string;
  action: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  note: string | null;
  by: string | null;
  at: string;
};

const STORES = [
  { code: "PN", name: "평내점" },
  { code: "HP", name: "광주점" },
  { code: "TG", name: "퇴계원점" },
  { code: "HQ", name: "본사" },
];
const STORE_NAME: Record<string, string> = Object.fromEntries(STORES.map((s) => [s.code, s.name]));
const ACTION_LABEL: Record<string, string> = { create: "등록", update: "수정", activate: "다시 사용", deactivate: "해지" };

const won = (n: number) => n.toLocaleString("ko-KR");
const man = (n: number) =>
  Math.abs(n) >= 1e8 ? `${(n / 1e8).toFixed(1)}억` : Math.abs(n) >= 10000 ? `${Math.round(n / 10000).toLocaleString("ko-KR")}만` : won(n);
const dayText = (d: number) => (d >= 31 ? "말일" : `${d}일`);

/** ILIKE 패턴 → 정규식 (\ 이스케이프, % → .*, _ → .) */
function likeToRegex(p: string) {
  let out = "";
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === "\\" && i + 1 < p.length) out += p[++i].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    else if (c === "%") out += ".*";
    else if (c === "_") out += ".";
    else out += c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${out}$`, "is");
}

const field =
  "h-9 rounded-lg border border-hairline bg-surface-2/80 px-2.5 text-sm text-ink outline-none transition-all focus:border-accent focus:bg-surface focus:ring-2 focus:ring-accent/15 disabled:opacity-50";
const btn = "h-9 rounded-lg px-4 text-sm font-semibold whitespace-nowrap transition-all disabled:opacity-50";
const sbtn = "h-7 rounded-lg border border-hairline bg-surface px-2.5 text-xs font-semibold whitespace-nowrap transition-colors hover:border-accent/50 hover:text-accent disabled:opacity-50";

export function FixedCostAdmin({
  rows,
  accounts,
  categories,
  paid,
  candidates,
  rules,
  log,
  asOf,
  canEdit,
}: {
  rows: FcRow[];
  accounts: Account[];
  categories: Category[];
  paid: PaidMonth[];
  candidates: FcCandidate[];
  rules: Rule[];
  log: FcLog[];
  asOf: string | null;
  canEdit: boolean;
}) {
  const [form, setForm] = useState<FixedCostInput | null>(null);
  const [msg, setMsg] = useState<FixedCostResult | null>(null);
  const [pending, start] = useTransition();
  const [show, setShow] = useState<"active" | "inactive" | "all">("active");
  const [store, setStore] = useState<string>("");
  const formRef = useRef<HTMLFormElement>(null);

  const catName = useMemo(() => Object.fromEntries(categories.map((c) => [c.code, c.name])) as Record<string, string>, [categories]);
  const acctName = useMemo(() => Object.fromEntries(accounts.map((a) => [a.id, a.alias])) as Record<number, string>, [accounts]);
  const compiled = useMemo(() => rules.map((r) => ({ re: likeToRegex(r.pattern), cat: r.category_code })), [rules]);
  const ruleFor = (cp: string) => compiled.find((r) => r.re.test(cp))?.cat ?? null;

  const month = asOf?.slice(0, 7) ?? "";
  const asOfDay = asOf ? Number(asOf.slice(8, 10)) : 0;
  const lastDay = asOf ? new Date(Number(asOf.slice(0, 4)), Number(asOf.slice(5, 7)), 0).getDate() : 31;
  const months3 = useMemo(() => {
    if (!asOf) return [];
    const y = Number(asOf.slice(0, 4));
    const m = Number(asOf.slice(5, 7));
    return [2, 1, 0].map((k) => {
      const d = new Date(y, m - 1 - k, 1);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    });
  }, [asOf]);
  const paidMap = useMemo(() => new Map(paid.map((p) => [`${p.id}:${p.month}`, p])), [paid]);

  type Status = { kind: "paid" | "due" | "late" | "off"; text: string };
  const statusOf = (r: FcRow): Status => {
    if (!r.is_active) return { kind: "off", text: "해지" };
    const p = paidMap.get(`${r.id}:${month}`);
    if (p) return { kind: "paid", text: `지급 ${won(p.amount)}` };
    const due = Math.min(r.pay_day, lastDay);
    if (asOfDay >= due + 3) return { kind: "late", text: `미지급 (${dayText(r.pay_day)} 지남)` };
    return { kind: "due", text: `예정 ${Number(month.slice(5))}/${due}` };
  };
  const spikeOf = (r: FcRow) =>
    months3
      .map((m) => paidMap.get(`${r.id}:${m}`))
      .filter((p): p is PaidMonth => !!p && p.abnormal)
      .pop();

  const active = rows.filter((r) => r.is_active);
  const monthlyBase = active.reduce((s, r) => s + r.amount, 0);
  const st = active.map(statusOf);
  const paidCnt = st.filter((s) => s.kind === "paid").length;
  const paidSum = active.reduce((s, r) => s + (paidMap.get(`${r.id}:${month}`)?.amount ?? 0), 0);
  const lateCnt = st.filter((s) => s.kind === "late").length;
  const spikeCnt = active.filter((r) => spikeOf(r)).length;

  const list = useMemo(() => {
    const order = (c: string) => STORES.findIndex((s) => s.code === c);
    return rows
      .filter((r) => (show === "all" || (show === "active") === r.is_active) && (!store || r.store_code === store))
      .sort((a, b) => order(a.store_code) - order(b.store_code) || a.pay_day - b.pay_day || a.id - b.id);
  }, [rows, show, store]);

  const open = (f: FixedCostInput) => {
    setForm(f);
    setMsg(null);
    requestAnimationFrame(() => formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  const blank = (): FixedCostInput => ({
    id: null,
    store_code: "PN",
    account_id: accounts.find((a) => a.store_code === "PN" && a.purpose === "purchase_out")?.id ?? null,
    name: "",
    category_code: "",
    counterparty: "",
    amount: 0,
    pay_day: 25,
    is_variable: false,
    note: "",
    add_rule: true,
  });
  const fromCandidate = (c: FcCandidate) =>
    open({
      id: null,
      store_code: c.store_code,
      account_id: c.account_id,
      name: c.category_code ? (catName[c.category_code] ?? "") : "",
      category_code: c.category_code && catName[c.category_code] ? c.category_code : "",
      counterparty: c.counterparty,
      amount: c.last_amount,
      pay_day: c.usual_day >= 28 ? 31 : c.usual_day,
      is_variable: c.max_amount > c.min_amount * 1.05,
      note: "",
      add_rule: true,
    });
  const edit = (r: FcRow) =>
    open({
      id: r.id,
      store_code: r.store_code,
      account_id: r.account_id,
      name: r.name,
      category_code: r.category_code,
      counterparty: r.counterparty,
      amount: r.amount,
      pay_day: r.pay_day,
      is_variable: r.is_variable,
      note: r.note,
      add_rule: true,
    });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    if (!form.category_code) return setMsg({ ok: false, message: "계정을 고르세요." });
    start(async () => {
      const r = await saveFixedCost(form);
      setMsg(r);
      if (r.ok) setForm(null);
    });
  };
  const toggle = (r: FcRow) => {
    if (
      r.is_active &&
      !window.confirm(`${STORE_NAME[r.store_code]} '${r.name}'을(를) 해지할까요?\n\n지급 예정에서 빠지고, 지난 지급 내역·점검 기록은 그대로 남습니다.`)
    )
      return;
    start(async () => setMsg(await setFixedCostActive(r.id, !r.is_active)));
  };

  const storeAccounts = form ? accounts.filter((a) => a.store_code === form.store_code) : [];
  const dup = form ? rows.find((r) => r.id !== form.id && r.account_id === form.account_id && r.counterparty === form.counterparty.trim()) : undefined;
  const formRule = form && form.counterparty.trim() ? ruleFor(form.counterparty.trim()) : null;
  const sameCp = form ? candidates.filter((c) => c.account_id === form.account_id).map((c) => c.counterparty) : [];

  return (
    <>
      <section className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Tile bar="from-indigo-500 to-violet-500" label="월 고정비 (기준 금액)" value={`${man(monthlyBase)}원`} sub={`사용 중 ${active.length}개 항목`} />
        <Tile bar="from-emerald-500 to-teal-400" label={`${Number(month.slice(5)) || ""}월 지급`} value={`${paidCnt} / ${active.length}`} sub={`${man(paidSum)}원 지급됨`} />
        <Tile
          bar="from-rose-500 to-orange-400"
          label="확인 필요"
          value={`${lateCnt + spikeCnt}건`}
          sub={lateCnt + spikeCnt ? `지급일 지남 ${lateCnt} · 전년 대비 급증 ${spikeCnt}` : "없음"}
          warn={lateCnt + spikeCnt > 0}
        />
        <Tile bar="from-amber-500 to-yellow-400" label="미등록 반복 출금" value={`${candidates.length}건`} sub="매달 나가는데 목록에 없음" warn={candidates.length > 0} />
      </section>

      {msg && (
        <p
          role={msg.ok ? "status" : "alert"}
          className={`mt-4 rounded-xl px-4 py-2.5 text-sm font-medium ${
            msg.ok ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300" : "bg-rose-500/12 text-critical"
          }`}
        >
          <span aria-hidden className="mr-1.5">
            {msg.ok ? "✓" : "⚠"}
          </span>
          {msg.message}
        </p>
      )}

      {candidates.length > 0 && (
        <section className="demo-card relative mt-5 overflow-hidden rounded-2xl border border-amber-300/60 p-5 sm:p-6 dark:border-amber-500/30">
          <div aria-hidden className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500" />
          <h2 className="font-bold text-ink">
            <span aria-hidden className="mr-1.5 text-serious">
              ▲
            </span>
            매달 나가는데 고정비 목록에 없는 출금
          </h2>
          <p className="mt-1 text-sm text-ink-2">
            최근 6개월 중 4개월 이상 같은 계좌에서 같은 이름으로 나간 출금입니다. 고정비로 등록하면 지급 예정과 급증 점검에 포함됩니다.
          </p>
          <div className="mt-3 overflow-x-auto rounded-xl border border-hairline">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="bg-surface-2 text-left text-xs text-ink-2">
                <tr className="border-b border-hairline">
                  <th className="px-3 py-2.5 font-semibold">통장 적요명</th>
                  <th className="py-2.5 pr-3 font-semibold">출금 계좌</th>
                  <th className="py-2.5 pr-3 font-semibold">현재 분류</th>
                  <th className="py-2.5 pr-3 text-right font-semibold">횟수</th>
                  <th className="py-2.5 pr-3 text-right font-semibold">최근 금액</th>
                  <th className="py-2.5 pr-3 text-right font-semibold">평균 (최소~최대)</th>
                  <th className="py-2.5 pr-3 font-semibold">주로 나간 날</th>
                  {canEdit && <th className="px-3 py-2.5 font-semibold" />}
                </tr>
              </thead>
              <tbody>
                {candidates.map((c) => (
                  <tr key={`${c.account_id}:${c.counterparty}`} className="border-b border-hairline/70 transition-colors hover:bg-surface-2/70 last:border-0">
                    <td className="px-3 py-2.5 font-semibold text-ink">{c.counterparty}</td>
                    <td className="py-2.5 pr-3">{c.account_alias}</td>
                    <td className="py-2.5 pr-3">{c.category_code ? (catName[c.category_code] ?? c.category_code) : <span className="text-ink-2">미분류</span>}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">
                      {c.months}개월 {c.tx_count}건
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums font-semibold">{won(c.last_amount)}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums text-ink-2">
                      {won(c.avg_amount)} ({man(c.min_amount)}~{man(c.max_amount)})
                    </td>
                    <td className="py-2.5 pr-3 tabular-nums">{dayText(c.usual_day >= 28 ? 31 : c.usual_day)}</td>
                    {canEdit && (
                      <td className="px-3 py-2.5 text-right">
                        <button type="button" disabled={pending} onClick={() => fromCandidate(c)} className={`${sbtn} border-indigo-300 bg-indigo-50/70 text-indigo-700 hover:bg-indigo-100 dark:border-indigo-500/40 dark:bg-indigo-950/40 dark:text-indigo-300`}>
                          고정비로 등록
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {canEdit && !form && (
        <div className="mt-5">
          <button type="button" onClick={() => open(blank())} className={`${btn} btn-gradient text-white`}>
            + 새 고정비 등록
          </button>
        </div>
      )}
      {canEdit && form && (
        <form ref={formRef} onSubmit={submit} className="demo-card relative mt-5 scroll-mt-20 overflow-hidden rounded-2xl border border-indigo-300/80 p-5 sm:p-6 dark:border-indigo-500/40">
          <div aria-hidden className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-emerald-500 via-cyan-500 to-indigo-500" />
          <h2 className="font-bold text-ink">{form.id ? "고정비 수정" : "새 고정비 등록"}</h2>
          <div className="mt-4 grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-xs font-medium text-ink-2">지점</span>
              <select
                value={form.store_code}
                onChange={(e) => {
                  const s = e.target.value;
                  const acc = accounts.filter((a) => a.store_code === s);
                  setForm({ ...form, store_code: s, account_id: (acc.find((a) => a.purpose === "purchase_out" || a.purpose === "hq_main") ?? acc[0])?.id ?? null });
                }}
                className={field}
              >
                {STORES.map((s) => (
                  <option key={s.code} value={s.code}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-xs font-medium text-ink-2">출금 계좌</span>
              <select value={form.account_id ?? ""} onChange={(e) => setForm({ ...form, account_id: Number(e.target.value) || null })} required className={field}>
                {storeAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.alias}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-xs font-medium text-ink-2">항목명</span>
              <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required maxLength={40} placeholder="예: 전단 광고" className={field} />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-xs font-medium text-ink-2">통장 적요명 (출금 때 통장에 찍히는 이름)</span>
              <input
                value={form.counterparty}
                onChange={(e) => setForm({ ...form, counterparty: e.target.value })}
                required
                maxLength={40}
                list="fc-counterparties"
                placeholder="예: (주)한솔기획"
                aria-invalid={!!dup}
                className={field}
              />
              <datalist id="fc-counterparties">
                {sameCp.map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
              {dup ? (
                <span className="text-xs font-medium text-critical">⚠ 같은 계좌·적요명으로 이미 등록됨: {dup.name}</span>
              ) : (
                <span className="text-xs text-ink-2">통장 내역의 거래처명과 글자 하나까지 똑같아야 지급 내역이 잡힙니다.</span>
              )}
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-xs font-medium text-ink-2">계정</span>
              <select value={form.category_code} onChange={(e) => setForm({ ...form, category_code: e.target.value })} required className={field}>
                <option value="">고르세요</option>
                {categories.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name}
                    {c.grp === "non_operating" ? " (영업외)" : ""}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex flex-col gap-1 text-sm">
              <span className="text-xs font-medium text-ink-2">기준 금액 · 지급일</span>
              <div className="flex items-center gap-2">
                <input
                  aria-label="기준 금액"
                  inputMode="numeric"
                  value={form.amount ? won(form.amount) : ""}
                  onChange={(e) => setForm({ ...form, amount: Number(e.target.value.replace(/\D/g, "")) || 0 })}
                  required
                  placeholder="0"
                  className={`${field} w-36 text-right tabular-nums`}
                />
                원 · 매월
                <select aria-label="지급일" value={form.pay_day} onChange={(e) => setForm({ ...form, pay_day: Number(e.target.value) })} className={field}>
                  {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                    <option key={d} value={d}>
                      {dayText(d)}
                    </option>
                  ))}
                </select>
              </div>
              <label className="mt-1 flex items-center gap-1.5 text-xs text-ink-2">
                <input type="checkbox" checked={form.is_variable} onChange={(e) => setForm({ ...form, is_variable: e.target.checked })} className="size-4 rounded accent-[var(--accent)]" />
                달마다 금액이 달라짐 (공과금·관리비 등 — 기준 금액은 평균)
              </label>
            </div>
            <label className="flex flex-col gap-1 text-sm sm:col-span-2 lg:col-span-3">
              <span className="text-xs font-medium text-ink-2">메모 (계약 기간·변경 사유 등, 선택)</span>
              <input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} maxLength={200} placeholder="예: 2027-03 계약 만료, 월 3% 인상 조건" className={field} />
            </label>
          </div>
          <div className="mt-4 text-sm">
            {formRule ? (
              <p className="text-ink-2">
                이 적요명은 이미 분류 규칙이 있어 출금이 <b className="text-ink">{catName[formRule] ?? formRule}</b>(으)로 자동 분류됩니다.
                {form.category_code && formRule !== form.category_code && (
                  <span className="text-ink">
                    {" "}
                    <span aria-hidden className="text-serious">
                      ▲
                    </span>{" "}
                    고른 계정과 다릅니다{form.id ? " — 수정해서 저장하면 규칙과 출금 계정이 새 계정으로 바뀝니다" : " — 규칙은 경리 화면에서 확인하세요"}.
                  </span>
                )}
              </p>
            ) : (
              <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-0.5 size-4 rounded accent-[var(--accent)]" checked={form.add_rule} onChange={(e) => setForm({ ...form, add_rule: e.target.checked })} />
                <span>
                  이 적요명으로 나간 출금을 <b>{catName[form.category_code] ?? "고른 계정"}</b>(으)로 자동 분류 (지금은 분류 규칙 없음)
                </span>
              </label>
            )}
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button disabled={pending || !!dup} className={`${btn} btn-gradient text-white`}>
              {pending ? "저장 중…" : form.id ? "수정 저장" : "등록"}
            </button>
            <button type="button" disabled={pending} onClick={() => setForm(null)} className={`${btn} border border-hairline bg-surface text-ink hover:bg-surface-2`}>
              취소
            </button>
          </div>
        </form>
      )}

      <section className="demo-card mt-5 rounded-2xl border border-hairline/90 p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="mr-auto font-bold text-ink">고정비 목록</h2>
          <div role="group" aria-label="지점" className="flex gap-1 rounded-xl border border-hairline bg-surface-2 p-1">
            {[{ code: "", name: "전체" }, ...STORES].map((s) => (
              <button
                key={s.code}
                type="button"
                aria-pressed={store === s.code}
                onClick={() => setStore(s.code)}
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-all ${
                  store === s.code ? "bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-xs" : "text-ink-2 hover:text-ink"
                }`}
              >
                {s.name}
              </button>
            ))}
          </div>
          <div role="group" aria-label="사용 여부" className="flex gap-1 rounded-xl border border-hairline bg-surface-2 p-1">
            {(
              [
                ["active", `사용 중 ${active.length}`],
                ["inactive", `해지 ${rows.length - active.length}`],
                ["all", `전체 ${rows.length}`],
              ] as const
            ).map(([v, l]) => (
              <button
                key={v}
                type="button"
                aria-pressed={show === v}
                onClick={() => setShow(v)}
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-all ${
                  show === v ? "bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-xs" : "text-ink-2 hover:text-ink"
                }`}
              >
                {l}
              </button>
            ))}
          </div>
        </div>
        <div className="mt-3 overflow-x-auto rounded-xl border border-hairline">
          <table className="w-full min-w-[1000px] text-sm">
            <thead className="bg-surface-2 text-left text-xs text-ink-2">
              <tr className="border-b border-hairline">
                <th className="px-3 py-2.5 font-semibold">지점 · 항목</th>
                <th className="py-2.5 pr-3 font-semibold">계정</th>
                <th className="py-2.5 pr-3 font-semibold">통장 적요명 · 출금 계좌</th>
                <th className="py-2.5 pr-3 text-right font-semibold">기준 금액</th>
                <th className="py-2.5 pr-3 font-semibold">지급일</th>
                {months3.map((m) => (
                  <th key={m} className="py-2.5 pr-3 text-right font-semibold">
                    {Number(m.slice(5))}월 지급
                  </th>
                ))}
                <th className="py-2.5 pr-3 font-semibold">{Number(month.slice(5)) || ""}월 상태</th>
                {canEdit && <th className="px-3 py-2.5 font-semibold" />}
              </tr>
            </thead>
            <tbody>
              {list.map((r) => {
                const s = statusOf(r);
                const spike = spikeOf(r);
                const rule = ruleFor(r.counterparty);
                return (
                  <tr key={r.id} className={`border-b border-hairline/70 transition-colors hover:bg-surface-2/70 last:border-0 ${r.is_active ? "" : "text-ink-2"}`}>
                    <td className="px-3 py-2.5">
                      <div className="font-semibold text-ink">
                        <span className="mr-1.5 text-xs font-normal text-ink-2">{STORE_NAME[r.store_code]}</span>
                        {r.name}
                        {!r.is_active && <span className="ml-1.5 rounded-full bg-surface-2 px-2 py-0.5 text-[10px] font-medium text-ink-2 ring-1 ring-hairline">해지</span>}
                      </div>
                      {r.note && <div className="text-xs text-ink-2">{r.note}</div>}
                    </td>
                    <td className="py-2.5 pr-3">
                      <span className="rounded-full bg-cyan-500/10 px-2.5 py-0.5 text-xs font-semibold text-cyan-700 dark:bg-cyan-400/15 dark:text-cyan-300">
                        {catName[r.category_code] ?? r.category_code}
                      </span>
                      {!rule && r.is_active && (
                        <div className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                          <span aria-hidden className="mr-0.5">
                            ▲
                          </span>
                          분류 규칙 없음
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 pr-3">
                      <span className="font-medium text-ink">{r.counterparty}</span>
                      <div className="text-xs text-ink-2">{acctName[r.account_id]}</div>
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums font-medium">
                      {won(r.amount)}
                      {r.is_variable && <div className="text-xs font-normal text-ink-2">변동 (평균)</div>}
                    </td>
                    <td className="py-2.5 pr-3 tabular-nums text-xs">매월 {dayText(r.pay_day)}</td>
                    {months3.map((m) => {
                      const p = paidMap.get(`${r.id}:${m}`);
                      return (
                        <td key={m} className="py-2.5 pr-3 text-right tabular-nums">
                          {p ? won(p.amount) : <span className="text-ink-2">—</span>}
                          {p?.abnormal && (
                            <div className="text-xs font-semibold text-rose-600 dark:text-rose-400">
                              <span aria-hidden>▲</span> 전년 {p.yoy}배
                            </div>
                          )}
                        </td>
                      );
                    })}
                    <td className="py-2.5 pr-3 whitespace-nowrap">
                      {s.kind === "paid" && (
                        <span className="inline-flex rounded-full bg-emerald-500/12 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300">
                          ✓ {s.text}
                        </span>
                      )}
                      {(() => {
                        const last = [...months3].reverse().map((m) => paidMap.get(`${r.id}:${m}`)).find(Boolean);
                        if (!r.is_active || r.is_variable || !last || last.amount === r.amount) return null;
                        const pct = ((last.amount - r.amount) / r.amount) * 100;
                        return (
                          <div className="mt-0.5 text-xs text-ink-2">
                            기준과 {pct > 0 ? "+" : ""}
                            {pct.toFixed(1)}% · 기준 금액 수정?
                          </div>
                        );
                      })()}
                      {s.kind === "due" && (
                        <span className="inline-flex rounded-full bg-surface-2 px-2.5 py-0.5 text-xs font-medium text-ink-2 ring-1 ring-hairline">
                          {s.text}
                        </span>
                      )}
                      {s.kind === "late" && (
                        <span className="inline-flex rounded-full bg-rose-500/12 px-2.5 py-0.5 text-xs font-semibold text-rose-700 dark:bg-rose-500/20 dark:text-rose-300">
                          <span aria-hidden className="mr-1">▲</span>
                          {s.text}
                        </span>
                      )}
                      {s.kind === "off" && <span className="text-ink-2">—</span>}
                      {spike && s.kind !== "off" && <div className="mt-0.5 text-xs text-ink-2">급증 점검: 대사 업무</div>}
                    </td>
                    {canEdit && (
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <button type="button" disabled={pending} onClick={() => edit(r)} className={sbtn}>
                          수정
                        </button>{" "}
                        <button type="button" disabled={pending} onClick={() => toggle(r)} className={`${sbtn} ${r.is_active ? "text-critical hover:border-rose-300 hover:text-critical" : "text-emerald-700 dark:text-emerald-300"}`}>
                          {r.is_active ? "해지" : "다시 사용"}
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
              {list.length === 0 && (
                <tr>
                  <td colSpan={canEdit ? 10 : 9} className="py-8 text-center text-ink-2">
                    조건에 맞는 고정비가 없습니다.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="mt-2.5 text-xs text-ink-2">
          월 지급액은 출금 계좌 + 통장 적요명이 같은 출금의 합계입니다. 지급일 3일 뒤까지는 주말·휴일 조정을 감안해 「예정」으로 둡니다.
        </p>
      </section>

      <details className="demo-card mt-5 rounded-2xl border border-hairline/90 p-5 sm:p-6">
        <summary className="cursor-pointer font-bold text-ink select-none hover:text-accent">변경 이력 ({log.length})</summary>
        {log.length === 0 ? (
          <p className="mt-2 text-sm text-ink-2">아직 기록이 없습니다.</p>
        ) : (
          <ul className="mt-3 space-y-2 text-sm">
            {log.map((l) => (
              <li key={l.id} className="flex flex-wrap gap-x-2 rounded-xl border border-hairline bg-surface-2/60 px-3 py-2">
                <span className="tabular-nums text-xs text-ink-2">{l.at}</span>
                <span className="font-semibold text-ink">{l.item}</span>
                <span className="rounded-full bg-indigo-500/10 px-2 py-0.5 text-xs font-semibold text-indigo-700 dark:bg-indigo-400/15 dark:text-indigo-300">
                  {ACTION_LABEL[l.action] ?? l.action}
                </span>
                {l.action === "update" && <span className="text-ink-2">{diff(l.before, l.after, catName, acctName)}</span>}
                {l.note && <span className="text-ink-2">· {l.note}</span>}
                <span className="text-ink-2">· {l.by ?? "—"}</span>
              </li>
            ))}
          </ul>
        )}
      </details>
    </>
  );
}

const FIELD_LABEL: Record<string, string> = {
  store_code: "지점",
  account_id: "계좌",
  name: "항목명",
  category_code: "계정",
  counterparty: "적요명",
  amount: "금액",
  pay_day: "지급일",
  is_variable: "변동",
  note: "메모",
};
function diff(
  a: Record<string, unknown> | null,
  b: Record<string, unknown> | null,
  catName: Record<string, string>,
  acctName: Record<number, string>,
) {
  if (!a || !b) return "";
  const show = (k: string, v: unknown) =>
    v == null || v === ""
      ? "—"
      : k === "category_code"
        ? (catName[String(v)] ?? v)
        : k === "account_id"
          ? (acctName[Number(v)] ?? v)
          : k === "amount"
            ? won(Number(v))
            : k === "pay_day"
              ? dayText(Number(v))
              : k === "store_code"
                ? (STORE_NAME[String(v)] ?? v)
                : k === "is_variable"
                  ? (v ? "예" : "아니오")
                  : String(v);
  return Object.keys(FIELD_LABEL)
    .filter((k) => String(a[k] ?? "") !== String(b[k] ?? ""))
    .map((k) => `${FIELD_LABEL[k]} ${show(k, a[k])} → ${show(k, b[k])}`)
    .join(", ");
}

function Tile({ label, value, sub, warn, bar = "from-indigo-500 to-cyan-400" }: { label: string; value: string; sub?: string; warn?: boolean; bar?: string }) {
  return (
    <div className="demo-card demo-card-hover relative overflow-hidden rounded-2xl border border-hairline/90 p-4">
      <div aria-hidden className={`absolute inset-x-0 top-0 h-1 bg-gradient-to-r ${bar}`} />
      <p className="text-xs font-medium text-ink-2">{label}</p>
      <p className="mt-1.5 text-xl font-bold tracking-tight tabular-nums text-ink">
        {warn && (
          <span aria-hidden className="mr-1 text-sm text-serious">
            ▲
          </span>
        )}
        {value}
      </p>
      {sub && <p className="mt-1 text-xs text-ink-2">{sub}</p>}
    </div>
  );
}
