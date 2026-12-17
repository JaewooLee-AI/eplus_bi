"use client";

import { useState, useTransition } from "react";
import type { Category, Vendor } from "@/lib/finance-data";
import {
  reclassifyTransaction,
  searchTransactions,
  type TxFilter,
  type TxRow,
  type TxSearchResult,
} from "@/app/finance/actions";
import { won } from "@/lib/format";
import { STORE_NAME } from "@/lib/stores";

const BY_LABEL: Record<string, string> = { rule: "규칙", manual: "수동", auto_transfer: "내부이체 매칭" };

const inputField =
  "h-9 rounded-lg border border-hairline bg-surface-2/80 px-3 text-sm text-ink outline-none transition-all focus:border-accent focus:bg-surface focus:ring-2 focus:ring-accent/15";

/** 통장 거래 검색 → 한 건씩 재분류 (수동 분류는 ETL 재실행에도 유지) */
export function TxSearch({ categories, vendors, asOf }: { categories: Category[]; vendors: Vendor[]; asOf: string }) {
  const [f, setF] = useState<TxFilter>({ q: "", from: "", to: asOf, category: "", dir: "all", amount: "" });
  const [res, setRes] = useState<TxSearchResult | null>(null);
  const [searching, startSearch] = useTransition();
  const [editing, setEditing] = useState<number | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const set = <K extends keyof TxFilter>(k: K, v: TxFilter[K]) => setF((p) => ({ ...p, [k]: v }));
  const run = (e?: React.FormEvent) => {
    e?.preventDefault();
    setEditing(null);
    setNotice(null);
    startSearch(async () => setRes(await searchTransactions(f)));
  };
  const catName = (c: string | null) => (c ? (categories.find((x) => x.code === c)?.name ?? c) : null);

  return (
    <div>
      <form onSubmit={run} className="flex flex-wrap items-end gap-2.5 text-sm">
        <Field label="검색어">
          <input
            type="search"
            value={f.q}
            onChange={(e) => set("q", e.target.value)}
            placeholder="거래처·적요·메모"
            className={`${inputField} w-44`}
          />
        </Field>
        <Field label="기간">
          <span className="flex items-center gap-1.5">
            <input
              type="date"
              value={f.from}
              onChange={(e) => set("from", e.target.value)}
              aria-label="시작일"
              className={`${inputField} px-2`}
            />
            <span className="text-ink-2">~</span>
            <input
              type="date"
              value={f.to}
              onChange={(e) => set("to", e.target.value)}
              aria-label="종료일"
              className={`${inputField} px-2`}
            />
          </span>
        </Field>
        <Field label="분류">
          <select
            value={f.category}
            onChange={(e) => set("category", e.target.value)}
            className={`${inputField} px-2`}
          >
            <option value="">전체</option>
            <option value="__none">미분류</option>
            {categories.map((c) => (
              <option key={c.code} value={c.code}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="방향">
          <select
            value={f.dir}
            onChange={(e) => set("dir", e.target.value as TxFilter["dir"])}
            className={`${inputField} px-2`}
          >
            <option value="all">전체</option>
            <option value="out">출금</option>
            <option value="in">입금</option>
          </select>
        </Field>
        <Field label="금액(원, 정확히)">
          <input
            inputMode="numeric"
            value={f.amount}
            onChange={(e) => set("amount", e.target.value)}
            placeholder="예: 3300000"
            className={`${inputField} w-36`}
          />
        </Field>
        <button type="submit" disabled={searching} className="btn-gradient h-9 rounded-lg px-4 text-sm font-semibold text-white disabled:opacity-50">
          {searching ? "검색 중…" : "검색"}
        </button>
      </form>

      {notice && (
        <p
          role="status"
          className={`mt-3 rounded-xl px-3.5 py-2 text-xs font-medium ${
            notice.ok
              ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
              : "bg-rose-500/12 text-rose-700 dark:text-rose-300"
          }`}
        >
          <span aria-hidden>{notice.ok ? "✓ " : "⚠ "}</span>
          {notice.text}
        </p>
      )}
      {res && !res.ok && <p className="mt-3 rounded-xl bg-rose-500/12 px-3.5 py-2 text-xs font-medium text-critical">⚠ {res.message}</p>}

      {res?.ok && (
        <div className="mt-4">
          <p className="mb-2 text-xs font-medium text-ink-2">
            {res.rows.length === 0
              ? "조건에 맞는 거래가 없습니다."
              : `${res.rows.length}건${res.limited ? " (최신 100건까지만 표시 — 조건을 좁혀 보세요)" : ""}`}
          </p>
          {res.rows.length > 0 && (
            <div className="max-h-[560px] overflow-auto rounded-xl border border-hairline">
              <table className="tabular w-full min-w-[960px] text-sm">
                <thead className="sticky top-0 z-10 bg-surface-2 text-xs text-ink-2">
                  <tr className="border-b border-hairline">
                    <th className="px-3 py-2.5 text-left font-semibold">일시</th>
                    <th className="px-2 py-2.5 text-left font-semibold">계좌</th>
                    <th className="px-2 py-2.5 text-left font-semibold">거래처 · 적요</th>
                    <th className="px-2 py-2.5 text-right font-semibold">금액</th>
                    <th className="px-2 py-2.5 text-left font-semibold">분류</th>
                    <th className="px-3 py-2.5 text-right font-semibold" aria-label="작업" />
                  </tr>
                </thead>
                <tbody>
                  {res.rows.map((r) =>
                    editing === r.id ? (
                      <EditRow
                        key={r.id}
                        r={r}
                        categories={categories}
                        vendors={vendors}
                        onCancel={() => setEditing(null)}
                        onSaved={(row, text) => {
                          setRes((p) => p && { ...p, rows: p.rows.map((x) => (x.id === row.id ? row : x)) });
                          setEditing(null);
                          setNotice({ ok: true, text });
                        }}
                      />
                    ) : (
                      <tr key={r.id} className="border-b border-hairline/60 align-top transition-colors hover:bg-surface-2/70 last:border-0">
                        <td className="px-3 py-2.5 whitespace-nowrap text-xs text-ink-2">{r.tx_datetime.slice(0, 16).replace("T", " ")}</td>
                        <td className="px-2 py-2.5 text-xs whitespace-nowrap text-ink-2">
                          <span className="font-medium text-ink">{r.account_alias}</span>
                          <br />
                          {STORE_NAME[r.store_code] ?? r.store_code}
                        </td>
                        <td className="px-2 py-2.5 font-medium text-ink">
                          {r.counterparty}
                          <span className="block text-xs font-normal text-ink-2">
                            {r.description}
                            {r.memo && ` · ${r.memo}`}
                          </span>
                        </td>
                        <td
                          className={`px-2 py-2.5 text-right font-semibold whitespace-nowrap ${
                            r.withdrawal > 0 ? "text-rose-600 dark:text-rose-400" : "text-emerald-600 dark:text-emerald-400"
                          }`}
                        >
                          {r.withdrawal > 0 ? `−${won(r.withdrawal)}` : `+${won(r.deposit)}`}
                        </td>
                        <td className="px-2 py-2.5">
                          {r.category_code ? (
                            <span className="inline-flex rounded-full bg-indigo-500/10 px-2.5 py-0.5 text-xs font-semibold text-indigo-700 dark:bg-indigo-400/15 dark:text-indigo-300">
                              {catName(r.category_code)}
                            </span>
                          ) : (
                            <span className="inline-flex rounded-full bg-amber-500/14 px-2.5 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
                              ● 미분류
                            </span>
                          )}
                          <span className="mt-0.5 block text-xs text-ink-2">
                            {r.vendor_name && `${r.vendor_name} · `}
                            {r.classified_by ? BY_LABEL[r.classified_by] ?? r.classified_by : ""}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          {r.transfer_group != null ? (
                            <span className="inline-flex rounded-full bg-surface-2 px-2.5 py-1 text-xs font-medium text-ink-2 ring-1 ring-hairline" title="내부이체로 자동 매칭된 거래는 변경할 수 없습니다">
                              잠금
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setNotice(null);
                                setEditing(r.id);
                              }}
                              className="h-8 rounded-lg border border-hairline bg-surface px-3 text-xs font-semibold text-ink transition-colors hover:border-accent/50 hover:text-accent"
                            >
                              재분류
                            </button>
                          )}
                        </td>
                      </tr>
                    ),
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs font-medium text-ink-2">{label}</span>
      {children}
    </label>
  );
}

function EditRow({
  r,
  categories,
  vendors,
  onCancel,
  onSaved,
}: {
  r: TxRow;
  categories: Category[];
  vendors: Vendor[];
  onCancel: () => void;
  onSaved: (row: TxRow, text: string) => void;
}) {
  const dir = r.withdrawal > 0 ? "out" : "in";
  const [cat, setCat] = useState(r.category_code ?? "");
  const [vendor, setVendor] = useState(r.vendor_id ? String(r.vendor_id) : "");
  const [memo, setMemo] = useState(r.memo ?? "");
  const [err, setErr] = useState<string | null>(null);
  const [saving, start] = useTransition();

  const options = categories.filter((c) => c.code !== "internal" && (c.flow === "both" || c.flow === dir));
  const isCogs = cat.startsWith("cogs_");
  const vendorOptions = isCogs ? vendors.filter((v) => "cogs_" + v.category === cat) : [];
  const before = categories.find((c) => c.code === r.category_code)?.name ?? "미분류";

  const save = () =>
    start(async () => {
      setErr(null);
      const res = await reclassifyTransaction({ id: r.id, category_code: cat, vendor_id: vendor ? Number(vendor) : null, memo });
      if (!res.ok || !res.row) return setErr(res.message);
      const after = categories.find((c) => c.code === cat)?.name ?? cat;
      onSaved(res.row, `${r.tx_datetime.slice(0, 10)} ${r.counterparty} ${won(r.withdrawal || r.deposit)}: ${before} → ${after}`);
    });

  return (
    <tr className="border-b border-hairline bg-indigo-50/50 align-top dark:bg-indigo-950/25">
      <td className="px-3 py-2.5 whitespace-nowrap text-xs text-ink-2">{r.tx_datetime.slice(0, 16).replace("T", " ")}</td>
      <td className="px-2 py-2.5 text-xs text-ink-2">{r.account_alias}</td>
      <td className="px-2 py-2.5 font-medium text-ink">
        {r.counterparty}
        <span className="block text-xs font-normal text-ink-2">{r.description}</span>
      </td>
      <td className="px-2 py-2.5 text-right font-semibold whitespace-nowrap text-ink">
        {r.withdrawal > 0 ? `−${won(r.withdrawal)}` : `+${won(r.deposit)}`}
      </td>
      <td className="px-2 py-2.5" colSpan={2}>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={cat}
            onChange={(e) => {
              setCat(e.target.value);
              setVendor("");
            }}
            aria-label="새 분류"
            className="h-9 rounded-lg border border-hairline bg-surface px-2.5 text-sm text-ink outline-none focus:border-accent"
          >
            <option value="">분류 선택</option>
            {options.map((c) => (
              <option key={c.code} value={c.code}>
                {c.name}
              </option>
            ))}
          </select>
          {isCogs && (
            <select
              value={vendor}
              onChange={(e) => setVendor(e.target.value)}
              aria-label="매입처"
              className="h-9 rounded-lg border border-hairline bg-surface px-2.5 text-sm text-ink outline-none focus:border-accent"
            >
              <option value="">매입처 선택</option>
              {vendorOptions.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          )}
          <input
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
            maxLength={200}
            placeholder="메모 (수정 사유 등)"
            aria-label="메모"
            className="h-9 w-48 rounded-lg border border-hairline bg-surface px-3 text-sm text-ink outline-none focus:border-accent"
          />
          <button
            type="button"
            onClick={save}
            disabled={saving || !cat}
            className="btn-gradient h-9 rounded-lg px-4 text-sm font-semibold text-white disabled:opacity-50"
          >
            {saving ? "저장 중…" : "저장"}
          </button>
          <button type="button" onClick={onCancel} className="h-9 rounded-lg border border-hairline bg-surface px-3 text-sm font-medium text-ink hover:bg-surface-2">
            취소
          </button>
        </div>
        {err && <p className="mt-1.5 text-xs font-medium text-critical">⚠ {err}</p>}
      </td>
    </tr>
  );
}
