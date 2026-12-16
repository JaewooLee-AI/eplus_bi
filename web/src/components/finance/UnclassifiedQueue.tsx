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
  const [done, setDone] = useState<string[]>([]); // 이번 세션에 확정한 내역 (행은 목록에서 사라지므로 위에 남김)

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
      <p className="rounded-xl border border-hairline p-4 text-sm text-ink-2">
        <span aria-hidden className="text-good-text">✓</span> 미분류 거래가 없습니다.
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
          className="h-9 w-48 rounded-md border border-hairline bg-surface px-3 text-ink"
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
        <span className="ml-auto text-xs text-ink-2">
          거래처 {shown.length}/{groups.length}곳 · 전체 {total.toLocaleString("ko-KR")}건
        </span>
      </div>

      {done.length > 0 && (
        <ul role="status" className="mb-3 space-y-1 rounded-xl border border-hairline bg-page p-3 text-xs text-good-text">
          {done.map((m, i) => (
            <li key={i}>
              <span aria-hidden>✓ </span>
              {m}
            </li>
          ))}
        </ul>
      )}
      <ul className="divide-y divide-hairline rounded-xl border border-hairline">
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
    <div role="group" aria-label={label} className="flex rounded-md border border-hairline p-0.5">
      {options.map(([v, l]) => (
        <button
          key={v}
          type="button"
          aria-pressed={value === v}
          onClick={() => onChange(v)}
          className={`rounded px-2.5 py-1 text-xs ${value === v ? "bg-ink text-surface" : "text-ink-2 hover:text-ink"}`}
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

  // 거래 방향에 맞는 분류만 (입금 거래에 출금 계정 선택 방지)
  const options = categories.filter(
    (c) => g.direction === "any" || c.flow === "both" || c.flow === g.direction,
  );
  const isCogs = cat.startsWith("cogs_");
  const vendorOptions = isCogs ? vendors.filter((v) => "cogs_" + v.category === cat) : [];
  const catName = (code: string | null) => categories.find((c) => c.code === code)?.name ?? code;

  return (
    <li className="p-3 sm:p-4">
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] lg:items-start">
        {/* 거래 요약 */}
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="font-medium text-ink">{g.counterparty}</span>
            <span className="text-xs text-ink-2">
              {g.store_codes.map((s) => STORE_NAME[s] ?? s).join("·")} · {g.sample_description}
            </span>
          </div>
          <p className="tabular mt-0.5 text-sm text-ink">
            {g.total_out > 0 && <span>출금 {krw(g.total_out)}</span>}
            {g.total_out > 0 && g.total_in > 0 && " · "}
            {g.total_in > 0 && <span>입금 {krw(g.total_in)}</span>}
            <span className="text-ink-2">
              {" "}
              · {g.tx_count}건 · {g.first_date === g.last_date ? g.first_date : `${g.first_date} ~ ${g.last_date}`}
            </span>
          </p>
          {g.suggested_category && (
            <p className="mt-1 text-xs text-ink-2">
              추천: <b className="font-medium text-ink">{catName(g.suggested_category)}</b>
              {g.suggest_source && ` (${SOURCE_LABEL[g.suggest_source]})`}
            </p>
          )}
          <details className="mt-1">
            <summary className="cursor-pointer text-xs text-ink-2 select-none">거래 {g.txs.length}건 보기</summary>
            <div className="mt-1 max-h-48 overflow-auto">
              <table className="tabular w-full text-xs">
                <tbody>
                  {g.txs.map((t) => (
                    <tr key={t.id} className="border-b border-hairline/60">
                      <td className="py-1 pr-2 whitespace-nowrap text-ink-2">{t.tx_datetime.slice(0, 16).replace("T", " ")}</td>
                      <td className="py-1 pr-2 text-ink-2">{t.account_alias}</td>
                      <td className="py-1 pr-2 text-ink-2">{t.description}</td>
                      <td className="py-1 text-right whitespace-nowrap text-ink">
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
            className="h-9 min-w-36 rounded-md border border-hairline bg-surface px-2 text-ink"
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
              className="h-9 min-w-36 rounded-md border border-hairline bg-surface px-2 text-ink"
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
          <label className="flex items-center gap-1.5 text-xs text-ink-2">
            <input type="checkbox" name="save_rule" defaultChecked className="size-4 accent-[var(--accent)]" />
            규칙으로 저장
          </label>
          <button
            type="submit"
            disabled={pending || !cat}
            className="h-9 rounded-md bg-accent px-4 text-sm font-medium text-white disabled:opacity-50"
          >
            {pending ? "저장 중…" : `${g.tx_count}건 확정`}
          </button>
          {state.message && (
            <p role="status" className={`w-full text-xs ${state.ok ? "text-good-text" : "text-critical"}`}>
              <span aria-hidden>{state.ok ? "✓ " : "⚠ "}</span>
              {state.message}
            </p>
          )}
        </form>
      </div>
    </li>
  );
}
