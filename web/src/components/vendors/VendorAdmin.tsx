"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { saveVendor, setVendorActive, type VendorInput, type VendorResult } from "@/app/vendors/actions";

export type VendorRow = {
  id: number;
  name: string;
  bank_label: string;
  biz_no: string;
  category: string;
  tax_type: "taxable" | "exempt";
  payment_cycle: "weekly" | "semimonthly" | "monthly";
  payment_day: number | null;
  is_active: boolean;
  invoice_count: number;
  invoice_amount_90d: number;
  last_issue_date: string | null;
  stores: string[];
  paid_90d: number;
  last_paid_date: string | null;
  rule_count: number;
};
export type Candidate = {
  biz_no: string;
  name: string;
  item_name: string;
  has_tax_invoice: boolean;
  has_invoice: boolean;
  invoice_count: number;
  total_amount: number;
  first_date: string;
  last_date: string;
  stores: string[];
};
export type BankName = { name: string; count: number; total: number; last: string };
export type VendorLog = {
  id: number;
  vendor: string;
  action: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  note: string | null;
  by: string | null;
  at: string;
};

const CATEGORIES = [
  { code: "produce", name: "농산" },
  { code: "meat", name: "정육" },
  { code: "seafood", name: "수산" },
  { code: "grocery", name: "공산(가공식품)" },
  { code: "deli", name: "반찬·즉석" },
  { code: "household", name: "생활용품" },
];
const CAT_NAME: Record<string, string> = Object.fromEntries(CATEGORIES.map((c) => [c.code, c.name]));
const STORE_NAME: Record<string, string> = { PN: "평내", HP: "광주", TG: "퇴계원", HQ: "본사" };
const STORE_ORDER = ["PN", "HP", "TG", "HQ"];
const storeText = (ss: string[]) => (ss.length ? [...ss].sort((a, b) => STORE_ORDER.indexOf(a) - STORE_ORDER.indexOf(b)).map((s) => STORE_NAME[s] ?? s).join("·") : "—");
const CYCLES = [
  { value: "weekly", label: "주 1회", help: "그 주 발행분 → 다음 주 월요일 지급" },
  { value: "semimonthly", label: "월 2회", help: "1~15일분 → 그달 말일, 16일~말일분 → 다음 달 15일 지급" },
  { value: "monthly", label: "월 1회", help: "한 달 발행분 → 다음 달 지급일에 지급" },
] as const;
const ACTION_LABEL: Record<string, string> = { create: "등록", update: "수정", activate: "사용 재개", deactivate: "사용 중지" };

const won = (n: number) => n.toLocaleString("ko-KR");
const man = (n: number) =>
  Math.abs(n) >= 1e8 ? `${(n / 1e8).toFixed(1)}억` : Math.abs(n) >= 10000 ? `${Math.round(n / 10000).toLocaleString("ko-KR")}만` : won(n);
const short = (d: string | null) => (d ? d.slice(5).replace("-", "/") : "—");
const fmtBiz = (s: string) => {
  const d = s.replace(/\D/g, "").slice(0, 10);
  return d.length <= 3 ? d : d.length <= 5 ? `${d.slice(0, 3)}-${d.slice(3)}` : `${d.slice(0, 3)}-${d.slice(3, 5)}-${d.slice(5)}`;
};
/** 세금계산서 상호 → 통장 표시명 추정 ((주)·주식회사 등 떼기) */
const guessLabel = (name: string) =>
  name
    .replace(/\(주\)|㈜|주식회사|\(유\)|유한회사|\(합\)|영농조합법인/g, "")
    .replace(/\s+/g, "")
    .trim();
const payText = (v: Pick<VendorRow, "payment_cycle" | "payment_day">) =>
  v.payment_cycle === "weekly" ? "주 1회 · 다음 주 월" : v.payment_cycle === "semimonthly" ? "월 2회 · 말일/15일" : `월 1회 · 다음 달 ${v.payment_day ?? 25}일`;

const field =
  "h-9 rounded-lg border border-hairline bg-surface-2/80 px-2.5 text-sm text-ink outline-none transition-all focus:border-accent focus:bg-surface focus:ring-2 focus:ring-accent/15 disabled:opacity-50";
const btn = "h-9 rounded-lg px-4 text-sm font-semibold whitespace-nowrap transition-all disabled:opacity-50";
const sbtn = "h-7 rounded-lg border border-hairline bg-surface px-2.5 text-xs font-semibold whitespace-nowrap transition-colors hover:border-accent/50 hover:text-accent disabled:opacity-50";

const EMPTY: VendorInput = {
  id: null,
  name: "",
  bank_label: "",
  biz_no: "",
  category: "",
  tax_type: "taxable",
  payment_cycle: "monthly",
  payment_day: 25,
  add_rule: true,
};

export function VendorAdmin({
  vendors,
  candidates,
  bankNames,
  log,
  canEdit,
}: {
  vendors: VendorRow[];
  candidates: Candidate[];
  bankNames: BankName[];
  log: VendorLog[];
  canEdit: boolean;
}) {
  const [form, setForm] = useState<VendorInput | null>(null);
  const [msg, setMsg] = useState<VendorResult | null>(null);
  const [pending, start] = useTransition();
  const [show, setShow] = useState<"active" | "inactive" | "all">("active");
  const [q, setQ] = useState("");
  const formRef = useRef<HTMLFormElement>(null);

  const active = vendors.filter((v) => v.is_active);
  const candTotal = candidates.reduce((s, c) => s + c.total_amount, 0);
  const inv90 = active.reduce((s, v) => s + v.invoice_amount_90d, 0);

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    const sd = s.replace(/\D/g, "");
    const order = (c: string) => CATEGORIES.findIndex((x) => x.code === c);
    return vendors.filter(
      (v) =>
        (show === "all" || (show === "active") === v.is_active) &&
        (!s ||
          v.name.toLowerCase().includes(s) ||
          v.bank_label.toLowerCase().includes(s) ||
          (sd.length >= 3 && v.biz_no.replace(/\D/g, "").includes(sd))),
    ).sort((a, b) => order(a.category) - order(b.category) || a.name.localeCompare(b.name, "ko"));
  }, [vendors, show, q]);

  const open = (f: VendorInput) => {
    setForm(f);
    setMsg(null);
    requestAnimationFrame(() => formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  const openFromCandidate = (c: Candidate) =>
    open({
      ...EMPTY,
      name: c.name,
      biz_no: fmtBiz(c.biz_no),
      bank_label: guessLabel(c.name),
      tax_type: c.has_invoice && !c.has_tax_invoice ? "exempt" : "taxable",
    });
  const openEdit = (v: VendorRow) =>
    open({
      id: v.id,
      name: v.name,
      bank_label: v.bank_label,
      biz_no: v.biz_no,
      category: v.category,
      tax_type: v.tax_type,
      payment_cycle: v.payment_cycle,
      payment_day: v.payment_day,
      add_rule: v.rule_count === 0,
    });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    if (!form.category) {
      setMsg({ ok: false, message: "품목군을 고르세요." });
      return;
    }
    start(async () => {
      const r = await saveVendor(form);
      setMsg(r);
      if (r.ok) setForm(null);
    });
  };
  const toggle = (v: VendorRow) => {
    if (
      v.is_active &&
      !window.confirm(
        `'${v.name}'을(를) 사용 중지할까요?\n\n지난 세금계산서·출금 연결과 보고서 숫자는 그대로입니다. 이 매입처 이름으로 들어오는 새 출금만 자동 분류되지 않습니다.`,
      )
    )
      return;
    start(async () => setMsg(await setVendorActive(v.id, !v.is_active)));
  };

  const bankHit = form ? bankNames.find((b) => b.name === form.bank_label.trim()) : undefined;
  const bizDup = form
    ? vendors.find((v) => v.id !== form.id && v.biz_no.replace(/\D/g, "") === form.biz_no.replace(/\D/g, "") && form.biz_no.replace(/\D/g, "").length === 10)
    : undefined;
  const candHit = form ? candidates.find((c) => c.biz_no.replace(/\D/g, "") === form.biz_no.replace(/\D/g, "")) : undefined;
  const editing = form?.id ? vendors.find((v) => v.id === form.id) : undefined;

  return (
    <>
      {/* 요약 */}
      <section className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Tile bar="from-indigo-500 to-violet-500" label="사용 중인 매입처" value={`${active.length}곳`} sub={vendors.length > active.length ? `사용 중지 ${vendors.length - active.length}곳` : undefined} />
        <Tile bar="from-emerald-500 to-teal-400" label="최근 90일 매입(세금계산서)" value={`${man(inv90)}원`} />
        <Tile
          bar="from-amber-500 to-rose-500"
          label="미등록 거래처"
          value={`${candidates.length}곳`}
          sub={candidates.length ? `세금계산서 ${won(candidates.reduce((s, c) => s + c.invoice_count, 0))}건 · ${man(candTotal)}원 누락` : "누락 없음"}
          warn={candidates.length > 0}
        />
        <Tile bar="from-cyan-500 to-sky-400" label="미분류 출금 거래처" value={`${bankNames.length}곳`} sub="통장 표시명 후보" />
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

      {/* 미등록 거래처 */}
      {candidates.length > 0 && (
        <section className="demo-card relative mt-5 overflow-hidden rounded-2xl border border-amber-300/60 p-5 sm:p-6 dark:border-amber-500/30">
          <div aria-hidden className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500" />
          <h2 className="font-bold text-ink">
            <span aria-hidden className="mr-1.5 text-serious">▲</span>
            매입처로 등록되지 않은 거래처
          </h2>
          <p className="mt-1 text-sm text-ink-2">
            아래 세금계산서는 업로드됐지만 매입처가 없어 매입 원가·지급 예정·지급 대사에서 빠져 있습니다. 등록하면 바로 연결됩니다.
          </p>
          <div className="mt-3 overflow-x-auto rounded-xl border border-hairline">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="bg-surface-2 text-left text-xs text-ink-2">
                <tr className="border-b border-hairline">
                  <th className="px-3 py-2.5 font-semibold">상호 · 사업자번호</th>
                  <th className="py-2.5 pr-3 font-semibold">품목(최근)</th>
                  <th className="py-2.5 pr-3 font-semibold">종류</th>
                  <th className="py-2.5 pr-3 text-right font-semibold">건수</th>
                  <th className="py-2.5 pr-3 text-right font-semibold">합계</th>
                  <th className="py-2.5 pr-3 font-semibold">지점</th>
                  <th className="py-2.5 pr-3 font-semibold">기간</th>
                  {canEdit && <th className="px-3 py-2.5 font-semibold" />}
                </tr>
              </thead>
              <tbody>
                {candidates.map((c) => (
                  <tr key={c.biz_no} className="border-b border-hairline/70 transition-colors hover:bg-surface-2/70 last:border-0">
                    <td className="px-3 py-2.5">
                      <div className="font-semibold text-ink">{c.name}</div>
                      <div className="text-xs text-ink-2 tabular-nums">{c.biz_no}</div>
                    </td>
                    <td className="py-2.5 pr-3 text-ink-2">{c.item_name}</td>
                    <td className="py-2.5 pr-3">{[c.has_tax_invoice && "세금계산서", c.has_invoice && "계산서(면세)"].filter(Boolean).join(" · ")}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">{won(c.invoice_count)}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums font-semibold">{won(c.total_amount)}</td>
                    <td className="py-2.5 pr-3">{storeText(c.stores)}</td>
                    <td className="py-2.5 pr-3 tabular-nums text-xs text-ink-2">
                      {short(c.first_date)}
                      {c.last_date !== c.first_date ? ` ~ ${short(c.last_date)}` : ""}
                    </td>
                    {canEdit && (
                      <td className="px-3 py-2.5 text-right">
                        <button type="button" disabled={pending} onClick={() => openFromCandidate(c)} className={`${sbtn} border-indigo-300 bg-indigo-50/70 text-indigo-700 hover:bg-indigo-100 dark:border-indigo-500/40 dark:bg-indigo-950/40 dark:text-indigo-300`}>
                          매입처로 등록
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

      {/* 등록·수정 */}
      {canEdit && !form && (
        <div className="mt-5">
          <button type="button" onClick={() => open({ ...EMPTY })} className={`${btn} btn-gradient text-white`}>
            + 새 매입처 등록
          </button>
        </div>
      )}
      {canEdit && form && (
        <form ref={formRef} onSubmit={submit} className="demo-card relative mt-5 scroll-mt-20 overflow-hidden rounded-2xl border border-indigo-300/80 p-5 sm:p-6 dark:border-indigo-500/40">
          <div aria-hidden className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-indigo-500 via-violet-500 to-cyan-400" />
          <h2 className="font-bold text-ink">{form.id ? `매입처 수정 · ${editing?.name ?? ""}` : "새 매입처 등록"}</h2>
          <div className="mt-4 grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-xs font-medium text-ink-2">상호 (세금계산서상)</span>
              <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required maxLength={60} placeholder="예: (주)새벽베이커리" className={field} />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-xs font-medium text-ink-2">사업자등록번호</span>
              <input
                value={form.biz_no}
                onChange={(e) => setForm({ ...form, biz_no: fmtBiz(e.target.value) })}
                required
                inputMode="numeric"
                placeholder="000-00-00000"
                aria-invalid={!!bizDup}
                className={`${field} tabular-nums`}
              />
              {bizDup && <span className="text-xs font-medium text-critical">⚠ 이미 등록됨: {bizDup.name}</span>}
              {!bizDup && candHit && (
                <span className="text-xs text-indigo-600 dark:text-indigo-300">
                  저장하면 미연결 세금계산서 {won(candHit.invoice_count)}건({won(candHit.total_amount)}원)이 연결됩니다.
                </span>
              )}
              {editing && editing.invoice_count > 0 && <span className="text-xs text-ink-2">세금계산서가 연결된 매입처는 사업자번호를 바꿀 수 없습니다.</span>}
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-xs font-medium text-ink-2">통장 표시명 (출금 때 통장에 찍히는 이름)</span>
              <input
                value={form.bank_label}
                onChange={(e) => setForm({ ...form, bank_label: e.target.value })}
                required
                maxLength={40}
                list="vendor-bank-names"
                placeholder="예: 새벽베이커리 / 대표자명"
                className={field}
              />
              <datalist id="vendor-bank-names">
                {bankNames.map((b) => (
                  <option key={b.name} value={b.name}>{`미분류 출금 ${b.count}건 · ${won(b.total)}원`}</option>
                ))}
              </datalist>
              {bankHit ? (
                <span className="text-xs text-emerald-600 dark:text-emerald-300">
                  미분류 출금 {won(bankHit.count)}건({won(bankHit.total)}원, 최근 {short(bankHit.last)})과 이름이 같습니다.
                </span>
              ) : (
                <span className="text-xs text-ink-2">개인사업자는 대표자 이름으로 찍히는 경우가 많습니다. 통장 내역에서 확인하세요.</span>
              )}
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-xs font-medium text-ink-2">품목군 (매입 원가 구분)</span>
              <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} required className={field}>
                <option value="">고르세요</option>
                {CATEGORIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <fieldset className="flex flex-col gap-1 text-sm">
              <legend className="mb-1 text-xs font-medium text-ink-2">과세 구분</legend>
              <div className="flex h-9 items-center gap-4">
                {(
                  [
                    ["taxable", "과세 (세금계산서)"],
                    ["exempt", "면세 (계산서)"],
                  ] as const
                ).map(([v, l]) => (
                  <label key={v} className="flex items-center gap-1.5">
                    <input type="radio" name="tax_type" checked={form.tax_type === v} onChange={() => setForm({ ...form, tax_type: v })} className="accent-[var(--accent)]" />
                    {l}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="flex flex-col gap-1 text-sm">
              <span className="text-xs font-medium text-ink-2">지급 조건</span>
              <div className="flex gap-2">
                <select
                  aria-label="지급 주기"
                  value={form.payment_cycle}
                  onChange={(e) => {
                    const c = e.target.value as VendorInput["payment_cycle"];
                    setForm({ ...form, payment_cycle: c, payment_day: c === "monthly" ? (form.payment_day && form.payment_day > 0 ? form.payment_day : 25) : c === "weekly" ? 0 : null });
                  }}
                  className={field}
                >
                  {CYCLES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
                {form.payment_cycle === "monthly" && (
                  <label className="flex items-center gap-1.5">
                    다음 달
                    <input
                      aria-label="지급일"
                      type="number"
                      min={1}
                      max={31}
                      value={form.payment_day ?? ""}
                      onChange={(e) => setForm({ ...form, payment_day: e.target.value ? Number(e.target.value) : null })}
                      required
                      className={`${field} w-16 tabular-nums`}
                    />
                    일
                  </label>
                )}
              </div>
              <span className="text-xs text-ink-2">{CYCLES.find((c) => c.value === form.payment_cycle)?.help} (휴일이면 영업일로 조정)</span>
            </div>
          </div>
          <label className="mt-4 flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5 size-4 rounded accent-[var(--accent)]" checked={form.add_rule} onChange={(e) => setForm({ ...form, add_rule: e.target.checked })} />
            <span>
              통장 표시명으로 나간 출금을 <b>매입-{CAT_NAME[form.category] ?? "품목군"}</b>으로 자동 분류
              {editing && editing.rule_count > 0 && <span className="text-ink-2"> (이미 규칙 {editing.rule_count}개가 있음 — 표시명을 바꾸면 규칙도 따라 바뀝니다)</span>}
              {editing && editing.rule_count === 0 && <span className="text-ink-2"> (지금은 분류 규칙이 없음)</span>}
            </span>
          </label>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button disabled={pending || !!bizDup} className={`${btn} btn-gradient text-white`}>
              {pending ? "저장 중…" : form.id ? "수정 저장" : "등록"}
            </button>
            <button type="button" disabled={pending} onClick={() => setForm(null)} className={`${btn} border border-hairline bg-surface text-ink hover:bg-surface-2`}>
              취소
            </button>
          </div>
        </form>
      )}

      {/* 목록 */}
      <section className="demo-card mt-5 rounded-2xl border border-hairline/90 p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="mr-auto font-bold text-ink">매입처 목록</h2>
          <div role="group" aria-label="사용 여부" className="flex gap-1 rounded-xl border border-hairline bg-surface-2 p-1">
            {(
              [
                ["active", `사용 중 ${active.length}`],
                ["inactive", `사용 중지 ${vendors.length - active.length}`],
                ["all", `전체 ${vendors.length}`],
              ] as const
            ).map(([v, l]) => (
              <button
                key={v}
                type="button"
                aria-pressed={show === v}
                onClick={() => setShow(v)}
                className={`rounded-lg px-3 py-1 text-xs font-semibold transition-all ${
                  show === v ? "bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-xs" : "text-ink-2 hover:text-ink"
                }`}
              >
                {l}
              </button>
            ))}
          </div>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="상호·표시명·사업자번호" aria-label="매입처 검색" className={`${field} w-48`} />
        </div>
        <div className="mt-3 overflow-x-auto rounded-xl border border-hairline">
          <table className="w-full min-w-[920px] text-sm">
            <thead className="bg-surface-2 text-left text-xs text-ink-2">
              <tr className="border-b border-hairline">
                <th className="px-3 py-2.5 font-semibold">상호 · 사업자번호</th>
                <th className="py-2.5 pr-3 font-semibold">품목군</th>
                <th className="py-2.5 pr-3 font-semibold">과세</th>
                <th className="py-2.5 pr-3 font-semibold">지급 조건</th>
                <th className="py-2.5 pr-3 font-semibold">통장 표시명</th>
                <th className="py-2.5 pr-3 text-right font-semibold">세금계산서 90일</th>
                <th className="py-2.5 pr-3 text-right font-semibold">출금 90일</th>
                <th className="py-2.5 pr-3 font-semibold">최근 발행</th>
                <th className="py-2.5 pr-3 font-semibold">지점</th>
                {canEdit && <th className="px-3 py-2.5 font-semibold" />}
              </tr>
            </thead>
            <tbody>
              {rows.map((v) => (
                <tr key={v.id} className={`border-b border-hairline/70 transition-colors hover:bg-surface-2/70 last:border-0 ${v.is_active ? "" : "text-ink-2"}`}>
                  <td className="px-3 py-2.5">
                    <div className="font-semibold text-ink">
                      {v.name}
                      {!v.is_active && <span className="ml-1.5 rounded-full bg-surface-2 px-2 py-0.5 text-[10px] font-medium text-ink-2 ring-1 ring-hairline">사용 중지</span>}
                    </div>
                    <div className="text-xs text-ink-2 tabular-nums">{v.biz_no}</div>
                  </td>
                  <td className="py-2.5 pr-3">
                    <span className="rounded-full bg-indigo-500/10 px-2.5 py-0.5 text-xs font-semibold text-indigo-700 dark:bg-indigo-400/15 dark:text-indigo-300">
                      {CAT_NAME[v.category] ?? v.category}
                    </span>
                  </td>
                  <td className="py-2.5 pr-3 text-xs">{v.tax_type === "exempt" ? "면세" : "과세"}</td>
                  <td className="py-2.5 pr-3 whitespace-nowrap text-xs">{payText(v)}</td>
                  <td className="py-2.5 pr-3">
                    {v.bank_label}
                    {v.rule_count === 0 && v.is_active && <div className="text-xs text-amber-700 dark:text-amber-300"><span aria-hidden className="mr-0.5">▲</span>자동 분류 규칙 없음</div>}
                  </td>
                  <td className="py-2.5 pr-3 text-right tabular-nums font-medium">{v.invoice_amount_90d ? won(v.invoice_amount_90d) : "—"}</td>
                  <td className="py-2.5 pr-3 text-right tabular-nums font-medium">{v.paid_90d ? won(v.paid_90d) : "—"}</td>
                  <td className="py-2.5 pr-3 tabular-nums text-xs">{short(v.last_issue_date)}</td>
                  <td className="py-2.5 pr-3 text-xs">{storeText(v.stores)}</td>
                  {canEdit && (
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      <button type="button" disabled={pending} onClick={() => openEdit(v)} className={sbtn}>
                        수정
                      </button>{" "}
                      <button type="button" disabled={pending} onClick={() => toggle(v)} className={`${sbtn} ${v.is_active ? "text-critical hover:border-rose-300 hover:text-critical" : "text-emerald-700 dark:text-emerald-300"}`}>
                        {v.is_active ? "사용 중지" : "다시 사용"}
                      </button>
                    </td>
                  )}
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={canEdit ? 10 : 9} className="py-8 text-center text-ink-2">
                    조건에 맞는 매입처가 없습니다.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* 변경 이력 */}
      <details className="demo-card mt-5 rounded-2xl border border-hairline/90 p-5 sm:p-6">
        <summary className="cursor-pointer font-bold text-ink select-none hover:text-accent">변경 이력 ({log.length})</summary>
        {log.length === 0 ? (
          <p className="mt-2 text-sm text-ink-2">아직 기록이 없습니다.</p>
        ) : (
          <ul className="mt-3 space-y-2 text-sm">
            {log.map((l) => (
              <li key={l.id} className="flex flex-wrap gap-x-2 rounded-xl border border-hairline bg-surface-2/60 px-3 py-2">
                <span className="tabular-nums text-xs text-ink-2">{l.at}</span>
                <span className="font-semibold text-ink">{l.vendor}</span>
                <span className="rounded-full bg-indigo-500/10 px-2 py-0.5 text-xs font-semibold text-indigo-700 dark:bg-indigo-400/15 dark:text-indigo-300">
                  {ACTION_LABEL[l.action] ?? l.action}
                </span>
                {l.action === "update" && <span className="text-ink-2">{diff(l.before, l.after)}</span>}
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
  name: "상호",
  bank_label: "표시명",
  biz_no: "사업자번호",
  category: "품목군",
  tax_type: "과세",
  payment_cycle: "주기",
  payment_day: "지급일",
};
function diff(a: Record<string, unknown> | null, b: Record<string, unknown> | null) {
  if (!a || !b) return "";
  const show = (k: string, v: unknown) =>
    k === "category" ? (CAT_NAME[String(v)] ?? v) : k === "tax_type" ? (v === "exempt" ? "면세" : "과세") : k === "payment_cycle" ? CYCLES.find((c) => c.value === v)?.label : (v ?? "—");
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
