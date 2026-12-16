"use server";

import { createHash } from "node:crypto";
import { refresh } from "next/cache";
import { guard } from "@/lib/upload/guard";
import { parseTaxFile, type TaxRow } from "@/lib/upload/tax-parse";
import type { CommitResult, StorePreview } from "@/lib/upload/store-preview";

const MAX_BYTES = 10 * 1024 * 1024;
type Store = { code: string; name: string; biz_no: string | null };
type Vendor = { id: number; name: string; biz_no: string; tax_type: "taxable" | "exempt" };
type Payload = {
  approval_no: string;
  direction: "purchase" | "sales";
  doc_type: "tax_invoice" | "invoice";
  issue_date: string;
  vendor_id: number | null;
  counterparty_name: string;
  counterparty_biz_no: string;
  item_name: string;
  supply_amount: number;
  tax_amount: number;
  total_amount: number;
};
const n = (v: number) => v.toLocaleString("ko-KR");
const todayKst = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());
const digits = (s: string | null | undefined) => String(s ?? "").replace(/\D/g, "");

async function analyze(fd: FormData) {
  const g = await guard();
  if (g.error) return { error: g.error } as const;
  const { supabase } = g;

  const file = fd.get("file");
  const storeCode = String(fd.get("store_code") ?? "");
  if (!(file instanceof File) || file.size === 0) return { error: "파일을 선택하세요." } as const;
  if (file.size > MAX_BYTES) return { error: "파일이 10MB를 넘습니다. 기간을 나눠서 내려받으세요." } as const;
  if (!/\.(xlsx|xls|csv)$/i.test(file.name)) return { error: "엑셀(.xlsx, .xls) 또는 CSV 파일만 올릴 수 있습니다." } as const;

  const { data: storesData } = await supabase.from("stores").select("code, name, biz_no");
  const allStores = (storesData ?? []) as Store[];
  const store = allStores.find((s) => s.code === storeCode && s.code !== "HQ");
  if (!store) return { error: "지점을 선택하세요." } as const;
  if (!store.biz_no) return { error: `${store.name}의 사업자번호가 등록되어 있지 않아 매입·매출을 구분할 수 없습니다.` } as const;
  const myBiz = digits(store.biz_no);

  const bytes = new Uint8Array(await file.arrayBuffer());
  const sha = createHash("sha256").update(bytes).digest("hex");
  const p = parseTaxFile(bytes, file.name, todayKst());
  const errors = [...p.errors];
  const warnings = [...p.warnings];

  const { data: same } = await supabase
    .from("upload_batches")
    .select("id")
    .eq("kind", "tax_invoice")
    .eq("store_code", store.code)
    .eq("file_sha256", sha)
    .eq("status", "active")
    .limit(1);
  if (same?.length) errors.unshift({ line: null, message: "같은 파일이 이미 이 지점에 업로드되어 있습니다." });

  /* 매입·매출 방향: 이 지점 사업자번호가 공급받는자면 매입, 공급자면 매출 */
  const { data: vendorData } = await supabase.from("vendors").select("id, name, biz_no, tax_type");
  const vendors = new Map(((vendorData ?? []) as Vendor[]).map((v) => [digits(v.biz_no), v]));
  const otherStore = (biz: string) => allStores.find((s) => s.code !== store.code && digits(s.biz_no) === digits(biz));
  const payload: (Payload & { line: number; vendorName: string | null })[] = [];
  const notMine: TaxRow[] = [];
  const unknownVendor = new Map<string, number>();
  const typeOff: string[] = [];
  for (const r of p.rows) {
    const dir = digits(r.buyer_biz_no) === myBiz ? "purchase" : digits(r.supplier_biz_no) === myBiz ? "sales" : null;
    if (!dir) {
      notMine.push(r);
      continue;
    }
    const cpBiz = dir === "purchase" ? r.supplier_biz_no : r.buyer_biz_no;
    const cpName = dir === "purchase" ? r.supplier_name : r.buyer_name;
    const v = dir === "purchase" ? vendors.get(digits(cpBiz)) : undefined;
    if (dir === "purchase" && !v) unknownVendor.set(cpName || cpBiz, (unknownVendor.get(cpName || cpBiz) ?? 0) + 1);
    if (v && (v.tax_type === "exempt") !== (p.docType === "invoice")) typeOff.push(v.name);
    payload.push({
      line: r.line,
      vendorName: v?.name ?? null,
      approval_no: r.approval_no,
      direction: dir,
      doc_type: p.docType!,
      issue_date: r.issue_date,
      vendor_id: v?.id ?? null,
      counterparty_name: cpName || "-",
      counterparty_biz_no: cpBiz,
      item_name: r.item_name,
      supply_amount: r.supply_amount,
      tax_amount: r.tax_amount,
      total_amount: r.total_amount,
    });
  }
  if (notMine.length) {
    const o = otherStore(notMine[0].buyer_biz_no) ?? otherStore(notMine[0].supplier_biz_no);
    errors.unshift({
      line: notMine[0].line,
      message: o
        ? `${notMine.length}건은 다른 지점(${o.name}) 사업자번호의 계산서입니다. 지점 선택(${store.name})을 확인하세요.`
        : `${notMine.length}건은 공급자·공급받는자 어디에도 ${store.name} 사업자번호(${store.biz_no})가 없습니다 (예: ${notMine[0].approval_no}).`,
    });
  }
  const dirs = new Set(payload.map((x) => x.direction));
  if (p.titleDirection && dirs.size === 1 && !dirs.has(p.titleDirection))
    warnings.push({ line: null, message: `파일 제목은 '${p.titleDirection === "purchase" ? "매입" : "매출"}'인데 사업자번호로 보면 '${dirs.has("purchase") ? "매입" : "매출"}'입니다. 사업자번호 기준으로 넣습니다.` });
  if (unknownVendor.size) {
    const ex = [...unknownVendor].slice(0, 3).map(([k, c]) => `${k} ${c}건`).join(", ");
    warnings.push({
      line: null,
      message: `매입처 목록에 없는 거래처 ${unknownVendor.size}곳 (${ex}). 반영은 되지만 원가(매입처별)·지급 예정 화면에는 빠집니다. 새 거래처면 상단 [매입처] 화면에서 등록하세요 — 등록하는 즉시 이 세금계산서들이 연결됩니다.`,
    });
  }
  if (typeOff.length)
    warnings.push({
      line: null,
      message: `${[...new Set(typeOff)].slice(0, 3).join(", ")}: 매입처 과세구분(${p.docType === "invoice" ? "과세" : "면세"})과 파일 종류(${p.docType === "invoice" ? "계산서" : "세금계산서"})가 다릅니다.`,
    });

  /* 이미 들어 있는 승인번호 */
  const existing = new Map<string, { store_code: string; total_amount: number }>();
  try {
    const nos = payload.map((x) => x.approval_no);
    for (let i = 0; i < nos.length; i += 200) {
      const { data, error } = await supabase.from("tax_invoices").select("approval_no, store_code, total_amount").in("approval_no", nos.slice(i, i + 200));
      if (error) throw new Error(error.message);
      for (const d of data ?? []) existing.set(d.approval_no as string, { store_code: d.store_code as string, total_amount: d.total_amount as number });
    }
  } catch (e) {
    return { error: `기존 세금계산서를 확인하지 못했습니다: ${e instanceof Error ? e.message : e}` } as const;
  }
  const diff = payload.filter((x) => {
    const e = existing.get(x.approval_no);
    return e && (e.store_code !== store.code || e.total_amount !== x.total_amount);
  });
  if (diff.length)
    warnings.push({ line: diff[0].line, message: `${diff.length}건은 같은 승인번호가 다른 금액·지점으로 이미 들어 있어 건너뜁니다 (예: ${diff[0].approval_no}). 이력에서 이전 업로드를 확인하세요.` });
  const newCount = payload.filter((x) => !existing.has(x.approval_no)).length;

  const dates = payload.map((x) => x.issue_date).sort();
  const docLabel = p.docType === "invoice" ? "계산서(면세)" : "세금계산서";
  const dirLabel = dirs.size === 2 ? "매입·매출" : dirs.has("sales") ? "매출" : "매입";
  const byLine = [...payload].sort((a, b) => a.line - b.line);
  const sampleRows = byLine.length > 10 ? [...byLine.slice(0, 5), ...byLine.slice(-5)] : byLine;
  const preview: StorePreview = {
    ok: errors.length === 0 && newCount > 0,
    kind: "tax_invoice",
    kindLabel: `${dirLabel} ${docLabel}`,
    fileName: file.name,
    storeCode: store.code,
    storeName: store.name,
    sheetName: p.sheetName,
    headerLine: p.headerLine,
    columns: p.columns,
    total: payload.length,
    newCount,
    updCount: 0,
    dupCount: payload.length - newCount,
    from: dates[0] ?? null,
    to: dates[dates.length - 1] ?? null,
    unitLabel: "건 (계산서)",
    sumLabel: "합계금액",
    salesSum: payload.reduce((s, x) => s + x.total_amount, 0),
    changeBasis: "",
    changes: [],
    errors: errors.slice(0, 50),
    warnings,
    sampleHead: ["파일 행", "작성일자", "구분", "거래처", "매입처 연결", "품목", "공급가액", "세액", "합계"],
    sampleAlign: ["l", "l", "l", "l", "l", "l", "r", "r", "r"],
    sample: sampleRows.map((x) => [
      String(x.line),
      x.issue_date,
      x.direction === "purchase" ? "매입" : "매출",
      x.counterparty_name,
      x.direction === "sales" ? "—" : x.vendorName ? "✓" : "미등록",
      x.item_name || "—",
      n(x.supply_amount),
      n(x.tax_amount),
      n(x.total_amount),
    ]),
  };
  if (payload.length && newCount === 0 && errors.length === 0)
    preview.warnings.unshift({ line: null, message: "모든 승인번호가 이미 들어 있습니다. 새로 반영할 내용이 없습니다." });

  return { preview, payload, file, bytes, sha, supabase } as const;
}

export async function previewTax(fd: FormData): Promise<{ error: string } | { preview: StorePreview }> {
  const r = await analyze(fd);
  if ("error" in r) return { error: r.error! };
  return { preview: r.preview };
}

export async function commitTax(fd: FormData): Promise<CommitResult> {
  const r = await analyze(fd);
  if ("error" in r) return { ok: false, message: r.error! };
  const { preview, payload, file, bytes, sha, supabase } = r;
  if (!preview.ok) return { ok: false, message: "검사에서 오류가 있어 올릴 수 없습니다. 미리보기를 다시 확인하세요." };

  const ext = (file.name.match(/\.(xlsx|xls|csv)$/i)?.[1] ?? "bin").toLowerCase();
  const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15);
  const path = `tax/${preview.storeCode}/${stamp}_${sha.slice(0, 12)}.${ext}`;
  const up = await supabase.storage.from("uploads").upload(path, bytes, { contentType: file.type || "application/octet-stream" });
  if (up.error) return { ok: false, message: `원본 파일 보관에 실패했습니다: ${up.error.message}` };

  const rows = payload.map((x) => {
    const { line, vendorName, ...rest } = x;
    void line;
    void vendorName;
    return rest;
  });
  const { data, error } = await supabase.rpc("upload_tax_invoices", {
    p_store: preview.storeCode,
    p_file_name: file.name,
    p_file_sha256: sha,
    p_storage_path: path,
    p_rows: rows,
  });
  if (error) {
    await supabase.storage.from("uploads").remove([path]);
    return { ok: false, message: `업로드하지 못했습니다: ${error.message}` };
  }
  refresh();
  const d = data as { inserted: number; duplicate: number };
  return { ok: true, message: `${preview.storeName} ${preview.kindLabel}: 신규 ${n(d.inserted)}건 반영 · 이미 있는 승인번호 ${n(d.duplicate)}건 건너뜀` };
}
