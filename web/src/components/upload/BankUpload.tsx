"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import {
  commitBank,
  originalUrl,
  previewBank,
  revertBatch,
  type BankPreview,
  type CommitResult,
} from "@/app/upload/actions";

export type AccountOption = { id: number; label: string; lastDate: string | null };
export type BatchRow = {
  id: number;
  kind: string;
  target: string;
  fileName: string;
  period: string;
  total: number;
  inserted: number;
  updated: number;
  duplicate: number;
  status: "active" | "reverted";
  by: string;
  at: string;
  revertedBy: string | null;
  revertedAt: string | null;
  hasOriginal: boolean;
};

const field =
  "h-10 rounded-xl border border-hairline bg-surface-2/80 px-3 text-sm text-ink outline-none transition-all focus:border-accent focus:bg-surface focus:ring-2 focus:ring-accent/15 disabled:opacity-50";
const btn = "h-10 rounded-xl px-4 text-sm font-semibold whitespace-nowrap transition-all disabled:opacity-50";
const n = (v: number) => v.toLocaleString("ko-KR");

export function BankUpload({ accounts }: { accounts: AccountOption[] }) {
  const [accountId, setAccountId] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<BankPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CommitResult | null>(null);
  const [pending, start] = useTransition();
  const [stage, setStage] = useState<"preview" | "commit" | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const acct = accounts.find((a) => String(a.id) === accountId);

  const form = () => {
    const fd = new FormData();
    fd.set("account_id", accountId);
    if (file) fd.set("file", file);
    return fd;
  };
  const reset = (keepResult = false) => {
    setPreview(null);
    setError(null);
    if (!keepResult) setResult(null);
  };

  const runPreview = () =>
    start(async () => {
      setStage("preview");
      reset();
      const r = await previewBank(form());
      if ("error" in r) setError(r.error);
      else setPreview(r.preview);
      setStage(null);
    });

  const runCommit = () =>
    start(async () => {
      setStage("commit");
      const r = await commitBank(form());
      setResult(r);
      if (r.ok) {
        setPreview(null);
        setFile(null);
        if (fileRef.current) fileRef.current.value = "";
        router.refresh();
      }
      setStage(null);
    });

  return (
    <div className="mt-4">
      <div className="grid gap-3 sm:grid-cols-[1.2fr_1.4fr_auto] sm:items-end">
        <label className="flex flex-col gap-1.5 text-xs font-medium text-ink-2">
          계좌
          <select
            value={accountId}
            onChange={(e) => {
              setAccountId(e.target.value);
              reset();
            }}
            className={field}
            disabled={pending}
          >
            <option value="">계좌 선택</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5 text-xs font-medium text-ink-2">
          거래내역 파일 (.xlsx · .xls · .csv, 최대 10MB)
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
        <button onClick={runPreview} disabled={pending || !accountId || !file} className={`${btn} border border-hairline bg-surface text-ink hover:border-accent/50 hover:text-accent`}>
          {stage === "preview" ? "검사 중…" : "검사·미리보기"}
        </button>
      </div>
      {acct && (
        <p className="mt-2.5 text-xs text-ink-2">
          이 계좌의 마지막 거래일: <span className="tabular-nums font-semibold text-ink">{acct.lastDate ?? "없음"}</span>
          {acct.lastDate && " — 이 날짜부터(겹쳐도 됨) 오늘까지의 거래내역을 내려받아 올리세요."}
        </p>
      )}

      {error && (
        <p role="alert" className="mt-4 rounded-xl bg-rose-500/10 px-4 py-2.5 text-sm font-medium text-critical">
          <span aria-hidden className="mr-1.5">⚠</span>
          {error}
        </p>
      )}

      {result && (
        <div
          role={result.ok ? "status" : "alert"}
          className={`mt-4 rounded-xl border px-4 py-3 text-sm ${
            result.ok
              ? "border-emerald-200/80 bg-emerald-50/60 dark:border-emerald-500/25 dark:bg-emerald-950/30"
              : "border-rose-200/80 bg-rose-50/60 dark:border-rose-500/25 dark:bg-rose-950/30"
          }`}
        >
          <p className={`font-semibold ${result.ok ? "text-emerald-800 dark:text-emerald-200" : "text-critical"}`}>
            <span aria-hidden className="mr-1.5">{result.ok ? "✓" : "⚠"}</span>
            {result.message}
          </p>
          {result.ok && result.detail && result.detail.inserted > 0 && (
            <p className="mt-1 text-ink-2">
              자동 분류: 내부이체 {n(result.detail.transferRows ?? 0)}건 · 규칙 {n(result.detail.ruleRows ?? 0)}건 · 전체 미분류{" "}
              {n(result.detail.unclassified ?? 0)}건 —{" "}
              <Link href="/finance#queue" className="font-semibold text-accent underline">
                미분류 거래 분류하러 가기
              </Link>
            </p>
          )}
        </div>
      )}

      {preview && <PreviewPanel p={preview} pending={pending} committing={stage === "commit"} onCommit={runCommit} />}
    </div>
  );
}

function PreviewPanel({
  p,
  pending,
  committing,
  onCommit,
}: {
  p: BankPreview;
  pending: boolean;
  committing: boolean;
  onCommit: () => void;
}) {
  return (
    <div className="mt-5 border-t border-hairline pt-5">
      <h3 className="text-sm font-bold text-ink">검사 결과 — {p.fileName}</h3>

      <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <Stat k="거래 기간" v={p.from ? `${p.from} ~ ${p.to}` : "—"} />
        <Stat k="파일의 거래" v={`${n(p.total)}건`} />
        <Stat k="새로 반영" v={`${n(p.newCount)}건`} strong />
        <Stat k="이미 있음(건너뜀)" v={`${n(p.dupCount)}건`} />
        <Stat k="신규 입금 합계" v={`${n(p.depositSum)}원`} />
        <Stat k="신규 출금 합계" v={`${n(p.withdrawalSum)}원`} />
        <Stat k="계좌" v={p.accountLabel} />
        <Stat k="파일의 계좌번호" v={p.accountNoInFile ?? "찾지 못함"} />
      </dl>

      <p className="mt-3 text-xs text-ink-2">
        읽은 방식: 시트 「{p.sheetName}」 {p.headerLine}행을 머리글로 인식 ·{" "}
        {Object.entries(p.columns)
          .map(([k, v]) => `${k} ← "${v}"`)
          .join(", ")}{" "}
        · {p.order === "desc" ? "최신순 파일 → 오래된 순으로 정렬" : "오래된 순 파일"}
      </p>

      {p.errors.length > 0 && (
        <div className="mt-4">
          <p className="text-sm font-semibold text-critical">
            <span aria-hidden className="mr-1">⚠</span>오류 {p.errors.length}건 — 고친 뒤 다시 올려 주세요 (반영되지 않음)
          </p>
          <IssueList items={p.errors} />
        </div>
      )}
      {p.warnings.length > 0 && (
        <div className="mt-4">
          <p className="text-sm font-semibold text-amber-700 dark:text-amber-300">
            <span aria-hidden className="mr-1">△</span>확인 필요 {p.warnings.length}건 (반영은 가능)
          </p>
          <IssueList items={p.warnings} />
        </div>
      )}

      {p.sample.length > 0 && (
        <div className="mt-4 overflow-x-auto">
          <p className="mb-1.5 text-xs font-medium text-ink-2">
            새로 반영될 거래 {p.newCount > p.sample.length ? `(앞 5건 · 뒤 5건 / 전체 ${n(p.newCount)}건)` : ""}
          </p>
          <div className="overflow-x-auto rounded-xl border border-hairline">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="bg-surface-2 text-left text-xs text-ink-2">
                <tr className="border-b border-hairline">
                  <th className="px-3 py-2 font-semibold">파일 행</th>
                  <th className="py-2 pr-3 font-semibold">거래일시</th>
                  <th className="py-2 pr-3 font-semibold">적요</th>
                  <th className="py-2 pr-3 font-semibold">내용</th>
                  <th className="py-2 pr-3 text-right font-semibold">입금</th>
                  <th className="py-2 pr-3 text-right font-semibold">출금</th>
                  <th className="px-3 py-2 text-right font-semibold">잔액</th>
                </tr>
              </thead>
              <tbody>
                {p.sample.map((r) => (
                  <tr key={r.line} className="border-b border-hairline/70 last:border-0">
                    <td className="px-3 py-2 tabular-nums text-ink-2">{r.line}</td>
                    <td className="py-2 pr-3 whitespace-nowrap tabular-nums">{r.tx_datetime.slice(0, 16)}</td>
                    <td className="py-2 pr-3">{r.description}</td>
                    <td className="py-2 pr-3 font-medium">{r.counterparty}</td>
                    <td className="py-2 pr-3 text-right tabular-nums text-emerald-600 dark:text-emerald-400">{r.deposit ? n(r.deposit) : ""}</td>
                    <td className="py-2 pr-3 text-right tabular-nums text-rose-600 dark:text-rose-400">{r.withdrawal ? n(r.withdrawal) : ""}</td>
                    <td className="px-3 py-2 text-right tabular-nums font-medium">{n(r.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="mt-4 flex items-center gap-3">
        <button onClick={onCommit} disabled={!p.ok || pending} className={`${btn} btn-gradient text-white`}>
          {committing ? "반영 중…" : `${n(p.newCount)}건 반영하기`}
        </button>
        {!p.ok && <span className="text-xs text-ink-2">오류가 있거나 새 거래가 없어 반영할 수 없습니다.</span>}
      </div>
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

function IssueList({ items }: { items: { line: number | null; message: string }[] }) {
  return (
    <ul className="mt-1.5 max-h-48 overflow-y-auto rounded-xl border border-hairline bg-surface-2 px-3.5 py-2.5 text-sm">
      {items.map((e, i) => (
        <li key={i} className="py-0.5">
          {e.line != null && <span className="mr-2 tabular-nums text-ink-2">{e.line}행</span>}
          {e.message}
        </li>
      ))}
    </ul>
  );
}

export function UploadHistory({ batches }: { batches: BatchRow[] }) {
  const [msg, setMsg] = useState<CommitResult | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();

  if (batches.length === 0) return <p className="mt-3 text-sm text-ink-2">아직 업로드한 파일이 없습니다.</p>;

  return (
    <>
      {msg && (
        <p role={msg.ok ? "status" : "alert"} className={`mt-3 rounded-xl px-3.5 py-2 text-sm font-medium ${msg.ok ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300" : "bg-rose-500/12 text-critical"}`}>
          <span aria-hidden className="mr-1">{msg.ok ? "✓" : "⚠"}</span>
          {msg.message}
        </p>
      )}
      <div className="mt-3 overflow-x-auto rounded-xl border border-hairline">
        <table className="w-full min-w-[900px] text-sm">
          <thead className="bg-surface-2 text-left text-xs text-ink-2">
            <tr className="border-b border-hairline">
              <th className="px-3 py-2.5 font-semibold">올린 시각</th>
              <th className="py-2.5 pr-3 font-semibold">종류 · 대상</th>
              <th className="py-2.5 pr-3 font-semibold">파일</th>
              <th className="py-2.5 pr-3 font-semibold">거래 기간</th>
              <th className="py-2.5 pr-3 text-right font-semibold">신규 / 변경 / 같음</th>
              <th className="py-2.5 pr-3 font-semibold">올린 사람</th>
              <th className="py-2.5 pr-3 font-semibold">상태</th>
              <th className="px-3 py-2.5 font-semibold">
                <span className="sr-only">작업</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {batches.map((b) => (
              <tr key={b.id} className={`border-b border-hairline/70 transition-colors hover:bg-surface-2/70 last:border-0 ${b.status === "reverted" ? "text-ink-2" : ""}`}>
                <td className="px-3 py-2.5 whitespace-nowrap tabular-nums text-xs">{b.at}</td>
                <td className="py-2.5 pr-3">
                  <span className="rounded-full bg-indigo-500/10 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 dark:bg-indigo-400/15 dark:text-indigo-300">
                    {b.kind}
                  </span>{" "}
                  <span className="ml-1 font-medium text-ink">{b.target}</span>
                </td>
                <td className="max-w-[220px] truncate py-2.5 pr-3" title={b.fileName}>
                  {b.fileName}
                </td>
                <td className="py-2.5 pr-3 whitespace-nowrap tabular-nums text-xs">{b.period}</td>
                <td className="py-2.5 pr-3 text-right whitespace-nowrap tabular-nums font-medium">
                  {n(b.inserted)} / {b.kind === "은행" ? "–" : n(b.updated)} / {n(b.duplicate)}
                </td>
                <td className="py-2.5 pr-3 text-xs">{b.by}</td>
                <td className="py-2.5 pr-3 whitespace-nowrap">
                  {b.status === "active" ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300">
                      <span aria-hidden>●</span>반영됨
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-2.5 py-0.5 text-xs font-medium text-ink-2 ring-1 ring-hairline" title={`${b.revertedBy ?? ""} ${b.revertedAt ?? ""}`}>
                      <span aria-hidden>↺</span>되돌림 {b.revertedAt}
                    </span>
                  )}
                </td>
                <td className="px-3 py-2.5">
                  <div className="flex justify-end gap-1.5">
                    {b.hasOriginal && (
                      <button
                        disabled={pending}
                        onClick={() =>
                          start(async () => {
                            const r = await originalUrl(b.id);
                            if (r.url) window.location.href = r.url;
                            else setMsg({ ok: false, message: r.error ?? "원본을 열 수 없습니다." });
                          })
                        }
                        className="h-8 rounded-lg border border-hairline bg-surface px-2.5 text-xs font-medium hover:border-accent/50 hover:text-accent disabled:opacity-50"
                      >
                        원본
                      </button>
                    )}
                    {b.status === "active" && (
                      <button
                        disabled={pending}
                        onClick={() => {
                          if (
                            confirm(
                              b.kind === "은행"
                                ? `업로드 #${b.id} (${b.fileName})를 되돌릴까요?\n이 파일로 들어온 거래 ${n(b.inserted)}건이 삭제되고, 그 거래에 한 분류도 함께 사라집니다. 원본 파일은 보관됩니다.`
                                : `업로드 #${b.id} (${b.fileName})를 되돌릴까요?\n새로 들어온 ${n(b.inserted)}건은 삭제되고, 바뀐 ${n(b.updated)}건은 이전 값으로 돌아갑니다. 원본 파일은 보관됩니다.`,
                            )
                          )
                            start(async () => {
                              const r = await revertBatch(b.id);
                              setMsg(r);
                              if (r.ok) router.refresh();
                            });
                        }}
                        className="h-8 rounded-lg border border-rose-200 bg-rose-50/70 px-2.5 text-xs font-semibold text-critical hover:bg-rose-100 disabled:opacity-50 dark:border-rose-500/30 dark:bg-rose-950/40"
                      >
                        되돌리기
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
