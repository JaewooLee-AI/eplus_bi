"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { commitCard, previewCard } from "@/app/upload/card-actions";
import { commitPos, previewPos } from "@/app/upload/pos-actions";
import { commitTax, previewTax } from "@/app/upload/tax-actions";
import type { CommitResult, StorePreview } from "@/lib/upload/store-preview";

/** 지점 단위 파일 업로드 (POS 매출 · 카드 승인/정산) — 지점 선택 → 검사·미리보기 → 반영 */

export type StoreOption = { code: string; name: string; last: { label: string; date: string | null }[] };
export type UploadMode = "pos" | "card" | "tax";

const ACTIONS: Record<
  UploadMode,
  { preview: (fd: FormData) => Promise<{ error: string } | { preview: StorePreview }>; commit: (fd: FormData) => Promise<CommitResult>; fileLabel: string; hint: string }
> = {
  pos: { preview: previewPos, commit: commitPos, fileLabel: "POS 매출 파일", hint: "이 날짜부터(겹쳐도 됨) 어제까지를 내려받아 올리세요." },
  card: {
    preview: previewCard,
    commit: commitCard,
    fileLabel: "카드 승인내역 또는 정산(입금)내역 파일",
    hint: "승인내역은 이 날짜부터 어제까지, 정산내역은 입금 예정분까지 내려받아 올리세요 (겹쳐도 됨).",
  },
  tax: {
    preview: previewTax,
    commit: commitTax,
    fileLabel: "홈택스 세금계산서·계산서 목록 파일",
    hint: "이 날짜 무렵부터 오늘까지 조회해 내려받아 올리세요. 이미 있는 승인번호는 건너뜁니다.",
  },
};

const field =
  "h-10 rounded-xl border border-hairline bg-surface-2/80 px-3 text-sm text-ink outline-none transition-all focus:border-accent focus:bg-surface focus:ring-2 focus:ring-accent/15 disabled:opacity-50";
const btn = "h-10 rounded-xl px-4 text-sm font-semibold whitespace-nowrap transition-all disabled:opacity-50";
const n = (v: number) => v.toLocaleString("ko-KR");

export function StoreFileUpload({ stores, mode }: { stores: StoreOption[]; mode: UploadMode }) {
  const [storeCode, setStoreCode] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<StorePreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CommitResult | null>(null);
  const [stage, setStage] = useState<"preview" | "commit" | null>(null);
  const [pending, start] = useTransition();
  const fileRef = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const store = stores.find((s) => s.code === storeCode);
  const act = ACTIONS[mode];

  const form = () => {
    const fd = new FormData();
    fd.set("store_code", storeCode);
    if (file) fd.set("file", file);
    return fd;
  };
  const reset = () => {
    setPreview(null);
    setError(null);
    setResult(null);
  };

  return (
    <div className="mt-4">
      <div className="grid gap-3 sm:grid-cols-[1fr_1.6fr_auto] sm:items-end">
        <label className="flex flex-col gap-1.5 text-xs font-medium text-ink-2">
          지점
          <select
            value={storeCode}
            onChange={(e) => {
              setStoreCode(e.target.value);
              reset();
            }}
            className={field}
            disabled={pending}
          >
            <option value="">지점 선택</option>
            {stores.map((s) => (
              <option key={s.code} value={s.code}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5 text-xs font-medium text-ink-2">
          {act.fileLabel} (.xlsx · .xls · .csv, 최대 10MB)
          <input
            ref={fileRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            disabled={pending}
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              reset();
            }}
            className="h-10 rounded-xl border border-hairline bg-surface-2/80 px-2.5 py-1.5 text-sm text-ink file:mr-3 file:rounded-lg file:border-0 file:bg-indigo-500/12 file:px-3 file:py-1 file:text-xs file:font-semibold file:text-indigo-700 dark:file:bg-indigo-400/20 dark:file:text-indigo-300"
          />
        </label>
        <button
          onClick={() =>
            start(async () => {
              setStage("preview");
              reset();
              const r = await act.preview(form());
              if ("error" in r) setError(r.error);
              else setPreview(r.preview);
              setStage(null);
            })
          }
          disabled={pending || !storeCode || !file}
          className={`${btn} border border-hairline bg-surface text-ink hover:border-accent/50 hover:text-accent`}
        >
          {stage === "preview" ? "검사 중…" : "검사·미리보기"}
        </button>
      </div>
      {store && (
        <p className="mt-2.5 text-xs text-ink-2">
          {store.name} 마지막 날짜 —{" "}
          {store.last.map((l, i) => (
            <span key={l.label}>
              {i > 0 && " · "}
              {l.label} <span className="tabular-nums font-semibold text-ink">{l.date ?? "없음"}</span>
            </span>
          ))}
          . {act.hint}
        </p>
      )}

      {error && (
        <p role="alert" className="mt-4 rounded-xl bg-rose-500/10 px-4 py-2.5 text-sm font-medium text-critical">
          <span aria-hidden className="mr-1.5">⚠</span>
          {error}
        </p>
      )}
      {result && (
        <p
          role={result.ok ? "status" : "alert"}
          className={`mt-4 rounded-xl border px-4 py-3 text-sm font-semibold ${
            result.ok
              ? "border-emerald-200/80 bg-emerald-50/60 text-emerald-800 dark:border-emerald-500/25 dark:bg-emerald-950/30 dark:text-emerald-200"
              : "border-rose-200/80 bg-rose-50/60 text-critical dark:border-rose-500/25 dark:bg-rose-950/30"
          }`}
        >
          <span aria-hidden className="mr-1.5">{result.ok ? "✓" : "⚠"}</span>
          {result.message}
        </p>
      )}

      {preview && (
        <div className="mt-5 border-t border-hairline pt-5">
          <h3 className="text-sm font-bold text-ink">
            검사 결과 — {preview.fileName}{" "}
            <span className="ml-1.5 rounded-full bg-indigo-500/10 px-2.5 py-0.5 text-xs font-semibold text-indigo-700 dark:bg-indigo-400/15 dark:text-indigo-300">
              {preview.kindLabel}
            </span>
          </h3>
          <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <Stat k="지점" v={preview.storeName} />
            <Stat k="기간" v={preview.from ? `${preview.from} ~ ${preview.to}` : "—"} />
            <Stat k={preview.unitLabel} v={`${n(preview.total)}건`} />
            <Stat k={preview.sumLabel} v={`${n(preview.salesSum)}원`} />
            <Stat k="새로 추가" v={`${n(preview.newCount)}건`} strong />
            {mode !== "tax" && <Stat k="값 변경" v={`${n(preview.updCount)}건`} strong />}
            <Stat k={mode === "tax" ? "이미 있음(건너뜀)" : "같은 값(건너뜀)"} v={`${n(preview.dupCount)}건`} />
          </dl>
          <p className="mt-3 text-xs text-ink-2">
            읽은 방식: 시트 「{preview.sheetName}」 {preview.headerLine}행을 머리글로 인식 ·{" "}
            {Object.entries(preview.columns)
              .map(([k, v]) => `${k} ← "${v}"`)
              .join(", ")}
          </p>

          {preview.errors.length > 0 && (
            <Issues title={`오류 ${preview.errors.length}건 — 고친 뒤 다시 올려 주세요 (반영되지 않음)`} items={preview.errors} critical />
          )}
          {preview.warnings.length > 0 && <Issues title={`확인 필요 ${preview.warnings.length}건 (반영은 가능)`} items={preview.warnings} />}

          {preview.changes.length > 0 && (
            <div className="mt-4">
              <p className="mb-1.5 text-xs font-medium text-ink-2">
                바뀌는 값 {preview.updCount > preview.changes.length ? `(앞 ${preview.changes.length}건 / 전체 ${n(preview.updCount)}건)` : ""} —{" "}
                {preview.changeBasis} 기준
              </p>
              <div className="max-w-xl overflow-x-auto rounded-xl border border-hairline">
                <table className="w-full text-sm">
                  <thead className="bg-surface-2 text-left text-xs text-ink-2">
                    <tr className="border-b border-hairline">
                      <th className="px-3 py-2 font-semibold">항목</th>
                      <th className="py-2 pr-3 text-right font-semibold">기존</th>
                      <th className="py-2 pr-3 text-right font-semibold">새 값</th>
                      <th className="px-3 py-2 text-right font-semibold">차이</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.changes.map((c) => (
                      <tr key={c.key} className="border-b border-hairline/70 last:border-0">
                        <td className="px-3 py-2 tabular-nums">{c.key}</td>
                        <td className="py-2 pr-3 text-right tabular-nums text-ink-2">{n(c.before)}</td>
                        <td className="py-2 pr-3 text-right tabular-nums font-medium">{n(c.after)}</td>
                        <td className={`px-3 py-2 text-right tabular-nums font-semibold ${c.after - c.before >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                          {c.after - c.before > 0 ? "+" : ""}
                          {n(c.after - c.before)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {preview.sample.length > 0 && (
            <div className="mt-4 overflow-x-auto">
              <p className="mb-1.5 text-xs font-medium text-ink-2">파일 내용 {preview.total > preview.sample.length ? `(앞 5건 · 뒤 5건 / 전체 ${n(preview.total)}건)` : ""}</p>
              <div className="overflow-x-auto rounded-xl border border-hairline">
                <table className="w-full min-w-[640px] text-sm">
                  <thead className="bg-surface-2 text-left text-xs text-ink-2">
                    <tr className="border-b border-hairline">
                      {preview.sampleHead.map((h, i) => (
                        <th key={h} className={`px-3 py-2 font-semibold ${preview.sampleAlign[i] === "r" ? "text-right" : ""}`}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {preview.sample.map((r, ri) => (
                      <tr key={ri} className="border-b border-hairline/70 last:border-0">
                        {r.map((c, i) => (
                          <td key={i} className={`px-3 py-2 tabular-nums ${i === 0 ? "text-ink-2" : "text-ink"} ${preview.sampleAlign[i] === "r" ? "text-right" : ""}`}>
                            {c}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="mt-4 flex items-center gap-3">
            <button
              onClick={() =>
                start(async () => {
                  setStage("commit");
                  const r = await act.commit(form());
                  setResult(r);
                  if (r.ok) {
                    setPreview(null);
                    setFile(null);
                    if (fileRef.current) fileRef.current.value = "";
                    router.refresh();
                  }
                  setStage(null);
                })
              }
              disabled={!preview.ok || pending}
              className={`${btn} btn-gradient text-white`}
            >
              {stage === "commit" ? "반영 중…" : `${n(preview.newCount + preview.updCount)}건 반영하기`}
            </button>
            {!preview.ok && <span className="text-xs text-ink-2">오류가 있거나 바뀔 내용이 없어 반영할 수 없습니다.</span>}
          </div>
        </div>
      )}
    </div>
  );
}

function Stat({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return (
    <div className="rounded-xl border border-hairline bg-surface-2/70 px-3 py-2">
      <dt className="text-[11px] font-medium text-ink-2">{k}</dt>
      <dd className={`mt-0.5 tabular-nums ${strong ? "font-bold text-indigo-600 dark:text-indigo-300" : "font-medium text-ink"}`}>{v}</dd>
    </div>
  );
}

function Issues({ title, items, critical }: { title: string; items: { line: number | null; message: string }[]; critical?: boolean }) {
  return (
    <div className="mt-4">
      <p className={`text-sm font-semibold ${critical ? "text-critical" : "text-amber-700 dark:text-amber-300"}`}>
        <span aria-hidden className="mr-1">{critical ? "⚠" : "△"}</span>
        {title}
      </p>
      <ul className="mt-1.5 max-h-48 overflow-y-auto rounded-xl border border-hairline bg-surface-2 px-3.5 py-2.5 text-sm">
        {items.map((e, i) => (
          <li key={i} className="py-0.5">
            {e.line != null && <span className="mr-2 tabular-nums text-ink-2">{e.line}행</span>}
            {e.message}
          </li>
        ))}
      </ul>
    </div>
  );
}
