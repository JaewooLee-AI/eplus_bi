"use server";

import { createHash } from "node:crypto";
import { refresh } from "next/cache";
import { guard } from "@/lib/upload/guard";
import { norm } from "@/lib/upload/common";
import { COMPANY_NAME, parseCardFile, type ApprovalRow, type CardKind, type SettlementRow } from "@/lib/upload/card-parse";
import type { CommitResult, StorePreview } from "@/lib/upload/store-preview";

const MAX_BYTES = 10 * 1024 * 1024;
const KIND_LABEL: Record<CardKind, string> = { card_approval: "카드 승인내역", card_settlement: "카드 정산(입금)내역" };

type Store = { code: string; name: string };
type DbApproval = Omit<ApprovalRow, "line" | "lines">;
type DbSettlement = Omit<SettlementRow, "line" | "lines">;
const n = (v: number) => v.toLocaleString("ko-KR");
const todayKst = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());
const addDays = (d: string, k: number) => {
  const x = new Date(d + "T00:00:00Z");
  x.setUTCDate(x.getUTCDate() + k);
  return x.toISOString().slice(0, 10);
};
const short = (s: Store) => s.name.replace(/점$/, "");
const matches = (v: string, s: Store) => norm(v) === norm(s.code) || norm(v).includes(norm(short(s)));
const keyOf = (r: { approval_date: string; card_company: string }) => `${r.approval_date}|${r.card_company}`;
const label = (r: { approval_date: string; card_company: string }) => `${r.approval_date} ${COMPANY_NAME[r.card_company]}`;
const pct = (v: number) => `${(v * 100).toFixed(2)}%`;

async function analyze(fd: FormData) {
  const g = await guard();
  if (g.error) return { error: g.error } as const;
  const { supabase } = g;

  const file = fd.get("file");
  const storeCode = String(fd.get("store_code") ?? "");
  if (!(file instanceof File) || file.size === 0) return { error: "파일을 선택하세요." } as const;
  if (file.size > MAX_BYTES) return { error: "파일이 10MB를 넘습니다. 기간을 나눠서 내려받으세요." } as const;
  if (!/\.(xlsx|xls|csv)$/i.test(file.name)) return { error: "엑셀(.xlsx, .xls) 또는 CSV 파일만 올릴 수 있습니다." } as const;

  const { data: storesData } = await supabase.from("stores").select("code, name");
  const stores = ((storesData ?? []) as Store[]).filter((s) => s.code !== "HQ");
  const store = stores.find((s) => s.code === storeCode);
  if (!store) return { error: "지점을 선택하세요." } as const;

  const bytes = new Uint8Array(await file.arrayBuffer());
  const sha = createHash("sha256").update(bytes).digest("hex");
  const today = todayKst();
  const p = parseCardFile(bytes, file.name, today);
  const errors = [...p.errors];
  const warnings = [...p.warnings];

  /* 지점 확인: '가맹점명' 열 값, 제목 줄 */
  for (const v of p.storeColumn) {
    const other = stores.find((s) => s.code !== store.code && matches(v, s));
    if (other) errors.unshift({ line: null, message: `파일에 다른 지점(${other.name}) 행이 있습니다: "${v}". 지점(가맹점)별로 나눠서 올리세요.` });
    else if (!matches(v, store)) warnings.push({ line: null, message: `'가맹점명' 열의 값 "${v}"을(를) 알 수 없습니다. 선택한 지점(${store.name})이 맞는지 확인하세요.` });
  }
  const title = p.titleText.join(" ");
  const titleOther = stores.find((s) => s.code !== store.code && title.includes(short(s)));
  if (titleOther && !title.includes(short(store)))
    errors.unshift({ line: null, message: `파일 제목에 "${titleOther.name}"이(가) 적혀 있습니다. 지점 선택(${store.name})을 확인하세요.` });
  if (!p.storeColumn.length && !title.includes(short(store)))
    warnings.push({ line: null, message: "파일에서 지점(가맹점) 표시를 찾지 못했습니다. 선택한 지점이 맞는지 확인하세요." });

  const kind = p.kind;
  if (kind) {
    const { data: same } = await supabase
      .from("upload_batches")
      .select("id")
      .eq("kind", kind)
      .eq("store_code", store.code)
      .eq("file_sha256", sha)
      .eq("status", "active")
      .limit(1);
    if (same?.length) errors.unshift({ line: null, message: "같은 파일이 이미 이 지점에 업로드되어 있습니다." });
  }

  const rows: (ApprovalRow | SettlementRow)[] = kind === "card_settlement" ? p.settlement : p.approval;
  const dates = [...new Set(rows.map((r) => r.approval_date))].sort();
  const from = dates[0] ?? null;
  const to = dates[dates.length - 1] ?? null;
  let newCount = 0;
  let updCount = 0;
  const changes: StorePreview["changes"] = [];

  if (kind && from && to) {
    const fetchAll = async <T,>(table: string, cols: string, dateCol: string, lo: string, hi: string) => {
      const acc: T[] = [];
      for (let off = 0; ; off += 1000) {
        const { data, error } = await supabase
          .from(table)
          .select(cols)
          .eq("store_code", store.code)
          .gte(dateCol, lo)
          .lte(dateCol, hi)
          .order("id")
          .range(off, off + 999);
        if (error) throw new Error(error.message);
        acc.push(...((data ?? []) as T[]));
        if (!data || data.length < 1000) break;
      }
      return acc;
    };
    try {
      const apprDb = await fetchAll<DbApproval>(
        "card_approvals",
        "approval_date, card_company, approval_count, approval_amount, cancel_amount",
        "approval_date",
        from,
        to,
      );
      const apprMap = new Map(apprDb.map((r) => [keyOf(r), r]));

      if (kind === "card_approval") {
        for (const r of p.approval) {
          const o = apprMap.get(keyOf(r));
          if (!o) newCount++;
          else if (o.approval_count !== r.approval_count || o.approval_amount !== r.approval_amount || o.cancel_amount !== r.cancel_amount) {
            updCount++;
            changes.push({ key: label(r), before: o.approval_amount - o.cancel_amount, after: r.approval_amount - r.cancel_amount });
          }
        }
        /* POS 카드매출과 대조: 반영 후 모습(DB + 파일)으로 날짜별 순승인 합계 */
        const merged = new Map(apprMap);
        for (const r of p.approval) merged.set(keyOf(r), r);
        const netByDay = new Map<string, number>();
        for (const r of merged.values()) netByDay.set(r.approval_date, (netByDay.get(r.approval_date) ?? 0) + r.approval_amount - r.cancel_amount);
        const { data: pos, error: posErr } = await supabase
          .from("pos_daily_payment")
          .select("sales_date, card_sales")
          .eq("store_code", store.code)
          .gte("sales_date", from)
          .lte("sales_date", to);
        if (posErr) throw new Error(posErr.message);
        const off = (pos ?? [])
          .map((x) => ({ d: x.sales_date as string, pos: x.card_sales as number, net: netByDay.get(x.sales_date as string) ?? 0 }))
          .filter((x) => dates.includes(x.d) && x.pos !== x.net);
        if (off.length)
          warnings.push({
            line: null,
            message: `${off.length}일은 순승인액(승인−취소) 합계가 POS 카드매출과 다릅니다 (예: ${off[0].d} 승인 ${n(off[0].net)} / POS ${n(off[0].pos)}, 차이 ${n(off[0].net - off[0].pos)}). 카드사가 빠졌거나 POS 마감 정정이 있었는지 확인하세요.`,
          });
        const perDay = new Map<string, number>();
        for (const r of p.approval) perDay.set(r.approval_date, (perDay.get(r.approval_date) ?? 0) + 1);
        const partial = [...perDay].filter(([, k]) => k < 8);
        if (partial.length)
          warnings.push({ line: null, message: `${partial.length}일은 카드사가 8곳보다 적습니다 (예: ${partial[0][0]} ${partial[0][1]}곳). 그날 사용이 없었던 카드사인지 확인하세요.` });

        const { data: last } = await supabase
          .from("card_approvals")
          .select("approval_date")
          .eq("store_code", store.code)
          .lt("approval_date", from)
          .order("approval_date", { ascending: false })
          .limit(1);
        const lastDate = last?.[0]?.approval_date as string | undefined;
        if (lastDate && addDays(lastDate, 1) < from)
          warnings.push({ line: null, message: `기존 마지막 승인일(${lastDate}) 다음부터 ${addDays(from, -1)}까지가 비어 있습니다. 빠진 기간이 있는지 확인하세요.` });
        const holes: string[] = [];
        for (let d = from; d <= to; d = addDays(d, 1)) if (!perDay.has(d)) holes.push(d);
        if (holes.length && p.errors.length === 0)
          warnings.push({ line: null, message: `파일 기간 중 ${holes.length}일이 없습니다 (예: ${holes.slice(0, 3).join(", ")}). 휴무일이면 그대로 두세요.` });
      } else {
        const setlDb = await fetchAll<DbSettlement>(
          "card_settlements",
          "approval_date, card_company, deposit_date, sales_amount, fee_amount, deposit_amount",
          "approval_date",
          from,
          to,
        );
        const setlMap = new Map(setlDb.map((r) => [keyOf(r), r]));
        for (const r of p.settlement) {
          const o = setlMap.get(keyOf(r));
          if (!o) newCount++;
          else if (o.deposit_date !== r.deposit_date || o.sales_amount !== r.sales_amount || o.fee_amount !== r.fee_amount || o.deposit_amount !== r.deposit_amount) {
            updCount++;
            changes.push({ key: label(r), before: o.deposit_amount, after: r.deposit_amount });
          }
        }
        /* 승인내역과 대조 */
        const noAppr = p.settlement.filter((r) => !apprMap.has(keyOf(r)));
        const amtOff = p.settlement.filter((r) => {
          const a = apprMap.get(keyOf(r));
          return a && a.approval_amount - a.cancel_amount !== r.sales_amount;
        });
        if (amtOff.length) {
          const a = apprMap.get(keyOf(amtOff[0]))!;
          warnings.push({
            line: amtOff[0].line,
            message: `${amtOff.length}건은 매출금액이 승인내역의 순승인액과 다릅니다 (예: ${label(amtOff[0])} 정산 ${n(amtOff[0].sales_amount)} / 승인 ${n(a.approval_amount - a.cancel_amount)}). 반영 후 [경리 업무 → 카드 승인 ↔ 정산 대사]에서 '금액 불일치'로 표시됩니다.`,
          });
        }
        if (noAppr.length)
          warnings.push({ line: null, message: `${noAppr.length}건은 아직 승인내역이 없습니다 (예: ${label(noAppr[0])}). 같은 기간의 승인내역도 올리면 대사가 정확해집니다.` });

        /* 계약 수수료율과 대조 (대사 화면과 같은 허용치: 10원 또는 매출의 0.05%) */
        const { data: fees, error: feeErr } = await supabase
          .from("card_fee_contracts")
          .select("card_company, fee_rate, effective_from")
          .eq("store_code", store.code)
          .order("effective_from", { ascending: false });
        if (feeErr) throw new Error(feeErr.message);
        const rateOf = (co: string, d: string) =>
          (fees ?? []).find((f) => f.card_company === co && (f.effective_from as string) <= d)?.fee_rate as number | undefined;
        const feeOff = p.settlement.filter((r) => {
          const rate = rateOf(r.card_company, r.approval_date);
          return rate != null && Math.abs(r.fee_amount - Math.round(r.sales_amount * rate)) > Math.max(10, r.sales_amount * 0.0005);
        });
        if (feeOff.length) {
          const f = feeOff[0];
          const rate = rateOf(f.card_company, f.approval_date)!;
          warnings.push({
            line: f.line,
            message: `${feeOff.length}건은 수수료가 계약 수수료율과 다릅니다 (예: ${label(f)} 수수료 ${n(f.fee_amount)} = ${pct(f.fee_amount / f.sales_amount)}, 계약 ${pct(rate)} 기준 ${n(Math.round(f.sales_amount * rate))}). 카드사에 확인하세요.`,
          });
        }
        if (p.futureDeposits)
          warnings.push({ line: null, message: `입금 예정(오늘 이후 입금일) ${p.futureDeposits}건이 들어 있습니다. 입금일이 지나면 통장 입금과 대사됩니다.` });
      }
    } catch (e) {
      return { error: `기존 카드 내역을 확인하지 못했습니다: ${e instanceof Error ? e.message : e}` } as const;
    }
    const big = changes.filter((c) => c.before && Math.abs(c.after - c.before) / Math.abs(c.before) > 0.1);
    if (big.length) warnings.push({ line: null, message: `기존 값보다 10% 넘게 바뀌는 항목이 ${big.length}건 있습니다. 아래 '바뀌는 값'을 확인하세요.` });
  }

  const byLine = [...rows].sort((a, b) => a.line - b.line);
  const sampleRows = byLine.length > 10 ? [...byLine.slice(0, 5), ...byLine.slice(-5)] : byLine;
  const lineCell = (r: { line: number; lines: number }) => (r.lines > 1 ? `${r.line}~ (${r.lines}줄)` : String(r.line));
  const isSetl = kind === "card_settlement";
  const preview: StorePreview = {
    ok: errors.length === 0 && newCount + updCount > 0,
    kind,
    kindLabel: kind ? KIND_LABEL[kind] + (p.detail ? " (건별)" : "") : "알 수 없음",
    fileName: file.name,
    storeCode: store.code,
    storeName: store.name,
    sheetName: p.sheetName,
    headerLine: p.headerLine,
    columns: p.columns,
    total: rows.length,
    newCount,
    updCount,
    dupCount: rows.length - newCount - updCount,
    from,
    to,
    unitLabel: "건 (승인일×카드사)",
    sumLabel: isSetl ? "입금액 합계" : "순승인액 합계",
    salesSum: isSetl ? p.settlement.reduce((s, r) => s + r.deposit_amount, 0) : p.approval.reduce((s, r) => s + r.approval_amount - r.cancel_amount, 0),
    changeBasis: isSetl ? "입금액" : "순승인액(승인−취소)",
    changes: changes.slice(0, 20),
    errors: errors.slice(0, 50),
    warnings,
    sampleHead: isSetl
      ? ["파일 행", "승인일", "카드사", "입금일", "매출금액", "수수료", "수수료율", "입금액"]
      : ["파일 행", "승인일", "카드사", "건수", "승인금액", "취소금액", "순승인액"],
    sampleAlign: isSetl ? ["l", "l", "l", "l", "r", "r", "r", "r"] : ["l", "l", "l", "r", "r", "r", "r"],
    sample: isSetl
      ? (sampleRows as SettlementRow[]).map((r) => [
          lineCell(r),
          r.approval_date,
          COMPANY_NAME[r.card_company],
          r.deposit_date,
          n(r.sales_amount),
          n(r.fee_amount),
          r.sales_amount ? pct(r.fee_amount / r.sales_amount) : "—",
          n(r.deposit_amount),
        ])
      : (sampleRows as ApprovalRow[]).map((r) => [
          lineCell(r),
          r.approval_date,
          COMPANY_NAME[r.card_company],
          n(r.approval_count),
          n(r.approval_amount),
          n(r.cancel_amount),
          n(r.approval_amount - r.cancel_amount),
        ]),
  };
  if (rows.length && newCount + updCount === 0 && errors.length === 0)
    preview.warnings.unshift({ line: null, message: "모든 값이 이미 같습니다. 새로 반영할 내용이 없습니다." });

  return { preview, rows, file, bytes, sha, supabase, kind } as const;
}

export async function previewCard(fd: FormData): Promise<{ error: string } | { preview: StorePreview }> {
  const r = await analyze(fd);
  if ("error" in r) return { error: r.error! };
  return { preview: r.preview };
}

export async function commitCard(fd: FormData): Promise<CommitResult> {
  const r = await analyze(fd);
  if ("error" in r) return { ok: false, message: r.error! };
  const { preview, rows, file, bytes, sha, supabase, kind } = r;
  if (!preview.ok || !kind) return { ok: false, message: "검사에서 오류가 있어 올릴 수 없습니다. 미리보기를 다시 확인하세요." };

  const ext = (file.name.match(/\.(xlsx|xls|csv)$/i)?.[1] ?? "bin").toLowerCase();
  const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15);
  const path = `card/${preview.storeCode}/${kind}/${stamp}_${sha.slice(0, 12)}.${ext}`;
  const up = await supabase.storage.from("uploads").upload(path, bytes, { contentType: file.type || "application/octet-stream" });
  if (up.error) return { ok: false, message: `원본 파일 보관에 실패했습니다: ${up.error.message}` };

  const payload = rows.map((row) => {
    const { line, lines, ...rest } = row;
    void line;
    void lines;
    return rest;
  });
  const { data, error } = await supabase.rpc(kind === "card_approval" ? "upload_card_approval" : "upload_card_settlement", {
    p_store: preview.storeCode,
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
  const d = data as { inserted: number; updated: number; duplicate: number };
  return {
    ok: true,
    message: `${preview.storeName} ${preview.kindLabel}: 신규 ${n(d.inserted)}건, 변경 ${n(d.updated)}건 반영 · 같은 값 ${n(d.duplicate)}건 건너뜀`,
  };
}
