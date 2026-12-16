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
  "h-10 rounded-md border border-hairline bg-surface px-2.5 text-sm text-ink outline-none focus:border-accent disabled:opacity-50";
const btn = "h-10 rounded-md px-4 text-sm whitespace-nowrap disabled:opacity-50";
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
    <div className="mt-3">
      <div className="grid gap-3 sm:grid-cols-[1fr_1.6fr_auto] sm:items-end">
        <label className="flex flex-col gap-1 text-xs text-ink-2">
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
        <label className="flex flex-col gap-1 text-xs text-ink-2">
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
            className="h-10 rounded-md border border-hairline bg-surface px-2 py-1.5 text-sm text-ink file:mr-3 file:rounded file:border-0 file:bg-page file:px-2.5 file:py-1 file:text-sm file:text-ink"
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
          className={`${btn} border border-hairline bg-surface text-ink`}
        >
          {stage === "preview" ? "검사 중…" : "검사·미리보기"}
        </button>
      </div>
      {store && (
        <p className="mt-2 text-xs text-ink-2">
          {store.name} 마지막 날짜 —{" "}
          {store.last.map((l, i) => (
            <span key={l.label}>
              {i > 0 && " · "}
              {l.label} <span className="tabular-nums text-ink">{l.date ?? "없음"}</span>
            </span>
          ))}
          . {act.hint}
        </p>
      )}

      {error && (
        <p role="alert" className="mt-4 text-sm text-critical">
          <span aria-hidden className="mr-1">⚠</span>
          {error}
        </p>
      )}
      {result && (
        <p role={result.ok ? "status" : "alert"} className={`mt-4 rounded-lg border border-hairline bg-page px-4 py-3 text-sm ${result.ok ? "text-ink" : "text-critical"}`}>
          <span aria-hidden className="mr-1">{result.ok ? "✓" : "⚠"}</span>
          {result.message}
        </p>
      )}

      {preview && (
        <div className="mt-5 border-t border-hairline pt-4">
          <h3 className="text-sm font-semibold">
            검사 결과 — {preview.fileName} <span className="ml-1 rounded bg-page px-1.5 py-0.5 text-xs font-normal text-ink">{preview.kindLabel}</span>
          </h3>
          <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-4">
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
              <p className="mb-1 text-xs text-ink-2">
                바뀌는 값 {preview.updCount > preview.changes.length ? `(앞 ${preview.changes.length}건 / 전체 ${n(preview.updCount)}건)` : ""} —{" "}
                {preview.changeBasis} 기준
              </p>
              <table className="w-full max-w-xl text-sm">
                <thead className="text-left text-xs text-ink-2">
                  <tr className="border-b border-hairline">
                    <th className="py-1.5 pr-3 font-medium">항목</th>
                    <th className="py-1.5 pr-3 text-right font-medium">기존</th>
                    <th className="py-1.5 pr-3 text-right font-medium">새 값</th>
                    <th className="py-1.5 text-right font-medium">차이</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.changes.map((c) => (
                    <tr key={c.key} className="border-b border-hairline last:border-0">
                      <td className="py-1.5 pr-3 tabular-nums">{c.key}</td>
                      <td className="py-1.5 pr-3 text-right tabular-nums text-ink-2">{n(c.before)}</td>
                      <td className="py-1.5 pr-3 text-right tabular-nums">{n(c.after)}</td>
                      <td className="py-1.5 text-right tabular-nums">
                        {c.after - c.before > 0 ? "+" : ""}
                        {n(c.after - c.before)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {preview.sample.length > 0 && (
            <div className="mt-4 overflow-x-auto">
              <p className="mb-1 text-xs text-ink-2">파일 내용 {preview.total > preview.sample.length ? `(앞 5건 · 뒤 5건 / 전체 ${n(preview.total)}건)` : ""}</p>
              <table className="w-full min-w-[640px] text-sm">
                <thead className="text-left text-xs text-ink-2">
                  <tr className="border-b border-hairline">
                    {preview.sampleHead.map((h, i) => (
                      <th key={h} className={`py-1.5 pr-3 font-medium ${preview.sampleAlign[i] === "r" ? "text-right" : ""}`}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {preview.sample.map((r, ri) => (
                    <tr key={ri} className="border-b border-hairline last:border-0">
                      {r.map((c, i) => (
                        <td key={i} className={`py-1.5 pr-3 tabular-nums ${i === 0 ? "text-ink-2" : ""} ${preview.sampleAlign[i] === "r" ? "text-right" : ""}`}>
                          {c}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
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
              className={`${btn} bg-accent font-medium text-white`}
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
    <div>
      <dt className="text-xs text-ink-2">{k}</dt>
      <dd className={`tabular-nums text-ink ${strong ? "font-semibold" : ""}`}>{v}</dd>
    </div>
  );
}

function Issues({ title, items, critical }: { title: string; items: { line: number | null; message: string }[]; critical?: boolean }) {
  return (
    <div className="mt-4">
      <p className={`text-sm font-medium ${critical ? "text-critical" : "text-ink"}`}>
        <span aria-hidden className="mr-1">{critical ? "⚠" : "△"}</span>
        {title}
      </p>
      <ul className="mt-1 max-h-48 overflow-y-auto rounded-md border border-hairline bg-page px-3 py-2 text-sm">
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
