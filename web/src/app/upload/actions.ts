"use server";

import { createHash } from "node:crypto";
import { refresh } from "next/cache";
import { guard } from "@/lib/upload/guard";
import { parseBankFile, type BankRow, type ParseIssue } from "@/lib/upload/bank-parse";

const MAX_BYTES = 10 * 1024 * 1024;

export type BankPreview = {
  ok: boolean; // 확정 가능 여부
  fileName: string;
  accountId: number;
  accountLabel: string;
  sheetName: string | null;
  headerLine: number | null;
  columns: Record<string, string>;
  order: "asc" | "desc" | null;
  accountNoInFile: string | null;
  total: number;
  newCount: number;
  dupCount: number;
  from: string | null;
  to: string | null;
  depositSum: number;
  withdrawalSum: number;
  errors: ParseIssue[];
  warnings: ParseIssue[];
  sample: BankRow[]; // 새로 들어갈 거래 앞·뒤 일부
};

export type CommitResult = {
  ok: boolean;
  message: string;
  detail?: { inserted: number; duplicate: number; ruleRows?: number; transferRows?: number; unclassified?: number };
};

type Account = { id: number; bank_name: string; account_no: string; alias: string };

const digits = (s: string) => s.replace(/\D/g, "");
const label = (a: Account) => `${a.alias} (${a.bank_name} ···${digits(a.account_no).slice(-4)})`;

/** 파일 읽기 + DB 대조 (계좌번호·중복·직전 잔액). 미리보기와 확정이 같은 검사를 쓴다 */
async function analyze(fd: FormData) {
  const g = await guard();
  if (g.error) return { error: g.error } as const;
  const { supabase } = g;

  const file = fd.get("file");
  const accountId = Number(fd.get("account_id"));
  if (!(file instanceof File) || file.size === 0) return { error: "파일을 선택하세요." } as const;
  if (file.size > MAX_BYTES) return { error: "파일이 10MB를 넘습니다. 기간을 나눠서 내려받으세요." } as const;
  if (!/\.(xlsx|xls|csv)$/i.test(file.name)) return { error: "엑셀(.xlsx, .xls) 또는 CSV 파일만 올릴 수 있습니다." } as const;
  if (!accountId) return { error: "계좌를 선택하세요." } as const;

  const { data: acct } = await supabase
    .from("bank_accounts")
    .select("id, bank_name, account_no, alias")
    .eq("id", accountId)
    .maybeSingle<Account>();
  if (!acct) return { error: "계좌를 찾을 수 없습니다." } as const;

  const bytes = new Uint8Array(await file.arrayBuffer());
  const sha = createHash("sha256").update(bytes).digest("hex");
  const parsed = parseBankFile(bytes, file.name);
  const errors = [...parsed.errors];
  const warnings = [...parsed.warnings];

  if (parsed.accountNoInFile && digits(parsed.accountNoInFile) !== digits(acct.account_no)) {
    errors.unshift({
      line: null,
      message: `파일의 계좌번호(${parsed.accountNoInFile})가 선택한 계좌(${acct.account_no})와 다릅니다. 계좌를 다시 선택하세요.`,
    });
  } else if (!parsed.accountNoInFile) {
    warnings.push({ line: null, message: "파일에서 계좌번호를 찾지 못했습니다. 선택한 계좌가 맞는지 확인하세요." });
  }

  const { data: same } = await supabase
    .from("upload_batches")
    .select("id, uploaded_at")
    .eq("kind", "bank")
    .eq("account_id", accountId)
    .eq("file_sha256", sha)
    .eq("status", "active")
    .limit(1);
  if (same?.length) errors.unshift({ line: null, message: "같은 파일이 이미 이 계좌에 업로드되어 있습니다." });

  /* 중복: 같은 계좌·시각·입출금·잔액 */
  const rows = parsed.rows;
  let fresh: BankRow[] = rows;
  if (rows.length) {
    const from = rows[0].tx_datetime;
    const to = rows[rows.length - 1].tx_datetime;
    const existing = new Set<string>();
    for (let off = 0; ; off += 1000) {
      const { data, error } = await supabase
        .from("bank_transactions")
        .select("tx_datetime, deposit, withdrawal, balance")
        .eq("account_id", accountId)
        .gte("tx_datetime", from)
        .lte("tx_datetime", to)
        .order("id")
        .range(off, off + 999);
      if (error) return { error: `기존 거래를 확인하지 못했습니다: ${error.message}` } as const;
      for (const t of data ?? []) existing.add(`${String(t.tx_datetime).replace("T", " ").slice(0, 19)}|${t.deposit}|${t.withdrawal}|${t.balance}`);
      if (!data || data.length < 1000) break;
    }
    fresh = rows.filter((r) => !existing.has(`${r.tx_datetime}|${r.deposit}|${r.withdrawal}|${r.balance}`));

    /* 직전 잔액과 이어지는지 (빠진 기간 감지) */
    if (fresh.length) {
      const first = fresh[0];
      const { data: prev } = await supabase
        .from("bank_transactions")
        .select("tx_datetime, balance")
        .eq("account_id", accountId)
        .lt("tx_datetime", first.tx_datetime)
        .order("tx_datetime", { ascending: false })
        .order("id", { ascending: false })
        .limit(1);
      const idx = rows.indexOf(first);
      const prevBal = idx > 0 ? rows[idx - 1].balance : prev?.[0]?.balance;
      if (prevBal != null && prevBal + first.deposit - first.withdrawal !== first.balance) {
        warnings.push({
          line: first.line,
          message: `첫 신규 거래가 기존 마지막 잔액(${Number(prevBal).toLocaleString()}원${
            idx > 0 ? "" : `, ${String(prev?.[0]?.tx_datetime ?? "").slice(0, 10)}`
          })과 이어지지 않습니다. 중간 기간이 빠졌을 수 있습니다.`,
        });
      }
    }
  }

  const preview: BankPreview = {
    ok: errors.length === 0 && fresh.length > 0,
    fileName: file.name,
    accountId,
    accountLabel: label(acct),
    sheetName: parsed.sheetName,
    headerLine: parsed.headerLine,
    columns: parsed.columns,
    order: parsed.order,
    accountNoInFile: parsed.accountNoInFile,
    total: rows.length,
    newCount: fresh.length,
    dupCount: rows.length - fresh.length,
    from: rows[0]?.tx_datetime.slice(0, 10) ?? null,
    to: rows[rows.length - 1]?.tx_datetime.slice(0, 10) ?? null,
    depositSum: fresh.reduce((s, r) => s + r.deposit, 0),
    withdrawalSum: fresh.reduce((s, r) => s + r.withdrawal, 0),
    errors: errors.slice(0, 50),
    warnings,
    sample: fresh.length > 10 ? [...fresh.slice(0, 5), ...fresh.slice(-5)] : fresh,
  };
  if (rows.length && fresh.length === 0 && errors.length === 0)
    preview.warnings.unshift({ line: null, message: "모든 거래가 이미 들어 있습니다. 새로 올릴 거래가 없습니다." });

  return { preview, rows, file, bytes, sha, supabase } as const;
}

export async function previewBank(fd: FormData): Promise<{ error: string } | { preview: BankPreview }> {
  const r = await analyze(fd);
  if ("error" in r) return { error: r.error! };
  return { preview: r.preview };
}

export async function commitBank(fd: FormData): Promise<CommitResult> {
  const r = await analyze(fd);
  if ("error" in r) return { ok: false, message: r.error! };
  const { preview, rows, file, bytes, sha, supabase } = r;
  if (!preview.ok) return { ok: false, message: "검사에서 오류가 있어 올릴 수 없습니다. 미리보기를 다시 확인하세요." };

  /* 원본 보관 (비공개 버킷) — 경로에는 한글 파일명을 쓰지 않음 */
  const ext = (file.name.match(/\.(xlsx|xls|csv)$/i)?.[1] ?? "bin").toLowerCase();
  const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15);
  const path = `bank/${preview.accountId}/${stamp}_${sha.slice(0, 12)}.${ext}`;
  const up = await supabase.storage
    .from("uploads")
    .upload(path, bytes, { contentType: file.type || "application/octet-stream", upsert: false });
  if (up.error) return { ok: false, message: `원본 파일 보관에 실패했습니다: ${up.error.message}` };

  const payload = rows.map(({ tx_datetime, description, counterparty, deposit, withdrawal, balance, memo }) => ({
    tx_datetime,
    description,
    counterparty,
    deposit,
    withdrawal,
    balance,
    memo,
  }));
  const { data, error } = await supabase.rpc("upload_bank_transactions", {
    p_account_id: preview.accountId,
    p_file_name: file.name,
    p_file_sha256: sha,
    p_storage_path: path,
    p_rows: payload,
  });
  if (error) {
    await supabase.storage.from("uploads").remove([path]);
    return { ok: false, message: `업로드하지 못했습니다: ${error.message}` };
  }
  refresh();
  const d = data as {
    inserted: number;
    duplicate: number;
    etl: { rule_rows: number; transfer_rows: number; unclassified: number } | null;
  };
  return {
    ok: true,
    message: `${preview.accountLabel}: 신규 ${d.inserted.toLocaleString()}건 반영, 중복 ${d.duplicate.toLocaleString()}건 건너뜀`,
    detail: {
      inserted: d.inserted,
      duplicate: d.duplicate,
      ruleRows: d.etl?.rule_rows,
      transferRows: d.etl?.transfer_rows,
      unclassified: d.etl?.unclassified,
    },
  };
}

export async function revertBatch(batchId: number): Promise<CommitResult> {
  const g = await guard();
  if (g.error) return { ok: false, message: g.error };
  const { data: b } = await g.supabase.from("upload_batches").select("kind").eq("id", batchId).maybeSingle();
  const fn = b?.kind === "tax_invoice" ? "revert_tax_upload" : "revert_upload";
  const { data, error } = await g.supabase.rpc(fn, { p_batch_id: batchId });
  if (error) return { ok: false, message: `되돌리지 못했습니다: ${error.message}` };
  refresh();
  const d = data as { deleted: number; restored: number; manual_lost: number };
  return {
    ok: true,
    message: `업로드 #${batchId} 되돌림 — ${d.deleted.toLocaleString()}건 삭제${d.restored ? `, ${d.restored.toLocaleString()}건 이전 값으로 복원` : ""}${
      d.manual_lost ? ` (수동 분류 ${d.manual_lost}건 포함)` : ""
    }`,
  };
}

/** 원본 파일 내려받기 (60초 유효 링크) */
export async function originalUrl(batchId: number): Promise<{ url?: string; error?: string }> {
  const g = await guard();
  if (g.error) return { error: g.error };
  const { data: b } = await g.supabase.from("upload_batches").select("storage_path, file_name").eq("id", batchId).maybeSingle();
  if (!b?.storage_path) return { error: "보관된 원본이 없습니다." };
  const { data, error } = await g.supabase.storage
    .from("uploads")
    .createSignedUrl(b.storage_path, 60, { download: b.file_name });
  if (error || !data) return { error: error?.message ?? "링크를 만들지 못했습니다." };
  return { url: data.signedUrl };
}
