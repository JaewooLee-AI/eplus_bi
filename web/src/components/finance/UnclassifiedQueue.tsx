"use client";

import { useActionState, useMemo, useState } from "react";
import type { Category, UnclassifiedGroup, Vendor } from "@/lib/finance-data";
import { classifyGroup, type ClassifyState } from "@/app/finance/actions";
import { krw, won } from "@/lib/format";
import { STORE_NAME } from "@/lib/stores";

type Sort = "amount" | "count" | "recent";
type Dir = "all" | "in" | "out";

/** 미분류 거래 큐: 거래처 단위로 묶어 한 번에 분류 + (선택) 자동분류 규칙 저장 */
export function UnclassifiedQueue({
  groups,
  categories,
  vendors,
}: {
  groups: UnclassifiedGroup[];
  categories: Category[];
  vendors: Vendor[];
}) {
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<Sort>("amount");
  const [dir, setDir] = useState<Dir>("all");
  const [done, setDone] = useState<string[]>([]);

  const shown = useMemo(() => {
    const k = q.trim().toLowerCase();
    const list = groups.filter(
      (g) =>
        (dir === "all" || g.direction === dir) &&
        (!k || g.counterparty.toLowerCase().includes(k) || g.sample_description.toLowerCase().includes(k)),
    );
    const amt = (g: UnclassifiedGroup) => g.total_in + g.total_out;
    return [...list].sort((a, b) =>
      sort === "amount" ? amt(b) - amt(a) : sort === "count" ? b.tx_count - a.tx_count : b.last_date.localeCompare(a.last_date),
    );
  }, [groups, q, sort, dir]);

  const total = groups.reduce((s, g) => s + g.tx_count, 0);

  if (groups.length === 0) {
    return (
      <p className="rounded-xl border border-emerald-200/80 bg-emerald-50/60 p-4 text-sm font-medium text-emerald-700 dark:border-emerald-500/25 dark:bg-emerald-950/30 dark:text-emerald-300">
        <span aria-hidden>✓</span> 미분류 거래가 없습니다.
      </p>
    );
  }

  return (
    <div>
      {/* 필터: 한 줄 */}
      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="거래처·적요 검색"
          aria-label="거래처·적요 검색"
          className="h-9 w-52 rounded-lg border border-hairline bg-surface-2/80 px-3 text-sm text-ink outline-none transition-all focus:border-accent focus:bg-surface focus:ring-2 focus:ring-accent/15"
        />
        <Segmented
          label="방향"
          value={dir}
          onChange={setDir}
          options={[
            ["all", "전체"],
            ["out", "출금"],
            ["in", "입금"],
          ]}
        />
        <Segmented
          label="정렬"
          value={sort}
          onChange={setSort}
          options={[
            ["amount", "금액순"],
            ["count", "건수순"],
            ["recent", "최근순"],
          ]}
        />
        <span className="tabular ml-auto rounded-full bg-surface-2 px-3 py-1 text-xs font-medium text-ink-2 ring-1 ring-hairline/80">
          거래처 {shown.length}/{groups.length}곳 · 전체 {total.toLocaleString("ko-KR")}건
        </span>
      </div>

      {done.length > 0 && (
        <ul role="status" className="mb-3 space-y-1 rounded-xl border border-emerald-200/80 bg-emerald-50/60 p-3 text-xs font-medium text-emerald-700 dark:border-emerald-500/25 dark:bg-emerald-950/30 dark:text-emerald-300">
          {done.map((m, i) => (
            <li key={i}>
              <span aria-hidden>✓ </span>
              {m}
            </li>
          ))}
        </ul>
      )}
      <ul className="divide-y divide-hairline overflow-hidden rounded-xl border border-hairline">
        {shown.map((g) => (
          <GroupRow
            key={g.counterparty}
            g={g}
            categories={categories}
            vendors={vendors}
            onSaved={(m) => setDone((d) => [m, ...d].slice(0, 5))}
          />
        ))}
      </ul>
    </div>
  );
}

function Segmented<T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: [T, string][];
}) {
  return (
    <div role="group" aria-label={label} className="flex rounded-xl border border-hairline bg-surface-2 p-1">
      {options.map(([v, l]) => (
        <button
          key={v}
          type="button"
          aria-pressed={value === v}
          onClick={() => onChange(v)}
          className={`rounded-lg px-3 py-1 text-xs font-medium transition-all ${
            value === v
              ? "bg-gradient-to-r from-indigo-600 to-violet-600 font-semibold text-white shadow-xs"
              : "text-ink-2 hover:text-ink"
          }`}
        >
          {l}
        </button>
      ))}
    </div>
  );
}

const SOURCE_LABEL = { manual: "과거 수동 분류", vendor: "매입처 통장표시명 일치" } as const;

function GroupRow({
  g,
  categories,
  vendors,
  onSaved,
}: {
  g: UnclassifiedGroup;
  categories: Category[];
  vendors: Vendor[];
  onSaved: (message: string) => void;
}) {
  const [state, action, pending] = useActionState<ClassifyState, FormData>(
    async (prev, fd) => {
      const r = await classifyGroup(prev, fd);
      if (r.ok && r.message) onSaved(r.message);
      return r;
    },
    { ok: false, message: null },
  );
  const [cat, setCat] = useState(g.suggested_category ?? "");
  const [vendor, setVendor] = useState(g.suggested_vendor_id ? String(g.suggested_vendor_id) : "");

  const options = categories.filter(
    (c) => g.direction === "any" || c.flow === "both" || c.flow === g.direction,
  );
  const isCogs = cat.startsWith("cogs_");
  const vendorOptions = isCogs ? vendors.filter((v) => "cogs_" + v.category === cat) : [];
  const catName = (code: string | null) => categories.find((c) => c.code === code)?.name ?? code;

  return (
    <li className="p-3.5 transition-colors hover:bg-surface-2/60 sm:p-4">
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] lg:items-start">
        {/* 거래 요약 */}
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-ink">{g.counterparty}</span>
            <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-ink-2 ring-1 ring-hairline/80">
              {g.store_codes.map((s) => STORE_NAME[s] ?? s).join("·")}
            </span>
            <span className="text-xs text-ink-2">{g.sample_description}</span>
          </div>
          <p className="tabular mt-1 text-sm font-semibold">
            {g.total_out > 0 && <span className="text-rose-600 dark:text-rose-400">출금 {krw(g.total_out)}</span>}
            {g.total_out > 0 && g.total_in > 0 && <span className="text-ink-2"> · </span>}
            {g.total_in > 0 && <span className="text-emerald-600 dark:text-emerald-400">입금 {krw(g.total_in)}</span>}
            <span className="font-normal text-ink-2">
              {" "}
              · {g.tx_count}건 · {g.first_date === g.last_date ? g.first_date : `${g.first_date} ~ ${g.last_date}`}
            </span>
          </p>
          {g.suggested_category && (
            <p className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-indigo-500/10 px-2.5 py-0.5 text-xs font-medium text-indigo-700 dark:bg-indigo-400/15 dark:text-indigo-300">
              추천: <b>{catName(g.suggested_category)}</b>
              {g.suggest_source && <span className="opacity-80">({SOURCE_LABEL[g.suggest_source]})</span>}
            </p>
          )}
          <details className="mt-1.5">
            <summary className="cursor-pointer text-xs font-medium text-ink-2 select-none hover:text-accent">거래 {g.txs.length}건 보기</summary>
            <div className="mt-2 max-h-48 overflow-auto rounded-lg border border-hairline">
              <table className="tabular w-full text-xs">
                <tbody>
                  {g.txs.map((t) => (
                    <tr key={t.id} className="border-b border-hairline/60 last:border-0">
                      <td className="px-2.5 py-1.5 whitespace-nowrap text-ink-2">{t.tx_datetime.slice(0, 16).replace("T", " ")}</td>
                      <td className="px-2 py-1.5 text-ink-2">{t.account_alias}</td>
                      <td className="px-2 py-1.5 text-ink-2">{t.description}</td>
                      <td className="px-2.5 py-1.5 text-right font-semibold whitespace-nowrap text-ink">
                        {t.withdrawal > 0 ? `−${won(t.withdrawal)}` : `+${won(t.deposit)}`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </div>

        {/* 분류 입력 */}
        <form action={action} className="flex flex-wrap items-center gap-2 text-sm">
          <input type="hidden" name="counterparty" value={g.counterparty} />
          <input type="hidden" name="direction" value={g.direction} />
          <select
            name="category_code"
            value={cat}
            onChange={(e) => {
              setCat(e.target.value);
              setVendor("");
            }}
            aria-label={`${g.counterparty} 분류`}
            className="h-9 min-w-36 rounded-lg border border-hairline bg-surface px-2.5 text-sm text-ink outline-none focus:border-accent"
            required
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
              name="vendor_id"
              value={vendor}
              onChange={(e) => setVendor(e.target.value)}
              aria-label={`${g.counterparty} 매입처`}
              className="h-9 min-w-36 rounded-lg border border-hairline bg-surface px-2.5 text-sm text-ink outline-none focus:border-accent"
              required
            >
              <option value="">매입처 선택</option>
              {vendorOptions.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} ({v.bank_label})
                </option>
              ))}
            </select>
          )}
          <label className="flex items-center gap-1.5 text-xs font-medium text-ink-2">
            <input type="checkbox" name="save_rule" defaultChecked className="size-4 rounded accent-[var(--accent)]" />
            규칙으로 저장
          </label>
          <button
            type="submit"
            disabled={pending || !cat}
            className="btn-gradient h-9 rounded-lg px-4 text-sm font-semibold text-white disabled:opacity-50"
          >
            {pending ? "저장 중…" : `${g.tx_count}건 확정`}
          </button>
          {state.message && (
            <p role="status" className={`w-full text-xs font-medium ${state.ok ? "text-good-text" : "text-critical"}`}>
              <span aria-hidden>{state.ok ? "✓ " : "⚠ "}</span>
              {state.message}
            </p>
          )}
        </form>
      </div>
    </li>
  );
}
