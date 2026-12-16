"use server";

import { createHash } from "node:crypto";
import { refresh } from "next/cache";
import { guard } from "@/lib/upload/guard";
import { norm } from "@/lib/upload/common";
import { parsePosFile, type CategoryRow, type PaymentRow, type PosKind } from "@/lib/upload/pos-parse";
import type { CommitResult, StorePreview } from "@/lib/upload/store-preview";

const MAX_BYTES = 10 * 1024 * 1024;
const KIND_LABEL: Record<PosKind, string> = { pos_payment: "결제수단별 일매출", pos_category: "대분류별 일매출" };
const CAT_NAME: Record<string, string> = {
  produce: "농산",
  meat: "정육",
  seafood: "수산",
  grocery: "공산",
  deli: "반찬·즉석",
  household: "생활용품",
};

export type PosPreview = StorePreview;

export type PosCommitResult = CommitResult;

type Store = { code: string; name: string };
const n = (v: number) => v.toLocaleString("ko-KR");
const todayKst = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());
const addDays = (d: string, k: number) => {
  const x = new Date(d + "T00:00:00Z");
  x.setUTCDate(x.getUTCDate() + k);
  return x.toISOString().slice(0, 10);
};
const short = (s: Store) => s.name.replace(/점$/, "");
const matches = (v: string, s: Store) => norm(v) === norm(s.code) || norm(v).includes(norm(short(s)));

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
  const p = parsePosFile(bytes, file.name, todayKst());
  const errors = [...p.errors];
  const warnings = [...p.warnings];

  /* 지점 확인: '지점' 열 값, 제목 줄 */
  for (const v of p.storeColumn) {
    const other = stores.find((s) => s.code !== store.code && matches(v, s));
    if (other) errors.unshift({ line: null, message: `파일에 다른 지점(${other.name}) 행이 있습니다: "${v}". 지점별로 나눠서 올리세요.` });
    else if (!matches(v, store)) warnings.push({ line: null, message: `'지점' 열의 값 "${v}"을(를) 알 수 없습니다. 선택한 지점(${store.name})이 맞는지 확인하세요.` });
  }
  const title = p.titleText.join(" ");
  const titleOther = stores.find((s) => s.code !== store.code && title.includes(short(s)));
  if (titleOther && !title.includes(short(store)))
    errors.unshift({ line: null, message: `파일 제목에 "${titleOther.name}"이(가) 적혀 있습니다. 지점 선택(${store.name})을 확인하세요.` });
  if (!p.storeColumn.length && !title.includes(short(store)))
    warnings.push({ line: null, message: "파일에서 지점 표시를 찾지 못했습니다. 선택한 지점이 맞는지 확인하세요." });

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

  const rows: (PaymentRow | CategoryRow)[] = kind === "pos_category" ? p.category : p.payment;
  const dates = [...new Set(rows.map((r) => r.sales_date))].sort();
  const from = dates[0] ?? null;
  const to = dates[dates.length - 1] ?? null;
  let newCount = 0;
  let updCount = 0;
  const changes: PosPreview["changes"] = [];

  if (kind && from && to) {
    /* 기존 값과 비교 */
    const fetchAll = async <T,>(table: string, cols: string) => {
      const acc: T[] = [];
      for (let off = 0; ; off += 1000) {
        const { data, error } = await supabase
          .from(table)
          .select(cols)
          .eq("store_code", store.code)
          .gte("sales_date", from)
          .lte("sales_date", to)
          .range(off, off + 999);
        if (error) throw new Error(error.message);
        acc.push(...((data ?? []) as T[]));
        if (!data || data.length < 1000) break;
      }
      return acc;
    };
    try {
      const payDb = await fetchAll<PaymentRow>(
        "pos_daily_payment",
        "sales_date, customer_count, total_sales, card_sales, cash_sales, local_currency_sales, delivery_sales",
      );
      const catDb = await fetchAll<CategoryRow>("pos_daily_category", "sales_date, category_code, gross_sales, discount_amount, net_sales");

      if (kind === "pos_payment") {
        const db = new Map(payDb.map((r) => [r.sales_date, r]));
        for (const r of p.payment) {
          const o = db.get(r.sales_date);
          if (!o) newCount++;
          else if (
            o.customer_count !== r.customer_count ||
            o.total_sales !== r.total_sales ||
            o.card_sales !== r.card_sales ||
            o.cash_sales !== r.cash_sales ||
            o.local_currency_sales !== r.local_currency_sales ||
            o.delivery_sales !== r.delivery_sales
          ) {
            updCount++;
            changes.push({ key: r.sales_date, before: o.total_sales, after: r.total_sales });
          }
        }
        // 대분류 합계와 대조 (DB에 대분류가 있는 날짜만)
        const catSum = new Map<string, number>();
        for (const c of catDb) catSum.set(c.sales_date, (catSum.get(c.sales_date) ?? 0) + c.net_sales);
        const off = p.payment.filter((r) => catSum.has(r.sales_date) && catSum.get(r.sales_date) !== r.total_sales);
        if (off.length)
          warnings.push({
            line: null,
            message: `${off.length}일은 총매출이 이미 들어 있는 대분류별 순매출 합계와 다릅니다 (예: ${off[0].sales_date} 총매출 ${n(off[0].total_sales)} / 대분류 합계 ${n(catSum.get(off[0].sales_date)!)}). 같은 기간의 대분류별 파일도 올리세요.`,
          });
      } else {
        const db = new Map(catDb.map((r) => [`${r.sales_date}|${r.category_code}`, r]));
        for (const r of p.category) {
          const o = db.get(`${r.sales_date}|${r.category_code}`);
          if (!o) newCount++;
          else if (o.gross_sales !== r.gross_sales || o.discount_amount !== r.discount_amount || o.net_sales !== r.net_sales) {
            updCount++;
            changes.push({ key: `${r.sales_date} ${CAT_NAME[r.category_code]}`, before: o.net_sales, after: r.net_sales });
          }
        }
        const fileSum = new Map<string, number>();
        const perDate = new Map<string, number>();
        for (const c of p.category) {
          fileSum.set(c.sales_date, (fileSum.get(c.sales_date) ?? 0) + c.net_sales);
          perDate.set(c.sales_date, (perDate.get(c.sales_date) ?? 0) + 1);
        }
        const partial = [...perDate].filter(([, k]) => k < 6);
        if (partial.length)
          warnings.push({ line: null, message: `${partial.length}일은 대분류가 6개보다 적습니다 (예: ${partial[0][0]} ${partial[0][1]}개). 판매가 없었던 분류인지 확인하세요.` });
        const payMap = new Map(payDb.map((r) => [r.sales_date, r.total_sales]));
        const off = [...fileSum].filter(([d, s]) => payMap.has(d) && payMap.get(d) !== s);
        if (off.length)
          warnings.push({
            line: null,
            message: `${off.length}일은 순매출 합계가 이미 들어 있는 결제수단별 총매출과 다릅니다 (예: ${off[0][0]} 대분류 합계 ${n(off[0][1])} / 총매출 ${n(payMap.get(off[0][0])!)}). 같은 기간의 결제수단별 파일도 올리세요.`,
          });
      }

      /* 빠진 날짜: 기존 마지막 날짜 다음부터 파일 시작 전까지 */
      const table = kind === "pos_payment" ? "pos_daily_payment" : "pos_daily_category";
      const { data: last } = await supabase
        .from(table)
        .select("sales_date")
        .eq("store_code", store.code)
        .lt("sales_date", from)
        .order("sales_date", { ascending: false })
        .limit(1);
      const lastDate = last?.[0]?.sales_date as string | undefined;
      if (lastDate && addDays(lastDate, 1) < from)
        warnings.push({ line: null, message: `기존 마지막 날짜(${lastDate}) 다음부터 ${addDays(from, -1)}까지가 비어 있습니다. 빠진 기간이 있는지 확인하세요.` });
      const inFile = new Set(dates);
      const holes: string[] = [];
      for (let d = from; d <= to; d = addDays(d, 1)) if (!inFile.has(d)) holes.push(d);
      // 오류로 읽지 못한 줄이 있으면 빠진 날짜로 오인하므로 생략
      if (holes.length && p.errors.length === 0) warnings.push({ line: null, message: `파일 기간 중 ${holes.length}일이 없습니다 (예: ${holes.slice(0, 3).join(", ")}). 휴무일이면 그대로 두세요.` });
    } catch (e) {
      return { error: `기존 매출을 확인하지 못했습니다: ${e instanceof Error ? e.message : e}` } as const;
    }
    const big = changes.filter((c) => c.before && Math.abs(c.after - c.before) / c.before > 0.1);
    if (big.length) warnings.push({ line: null, message: `기존 값보다 10% 넘게 바뀌는 항목이 ${big.length}건 있습니다. 아래 '바뀌는 값'을 확인하세요.` });
  }

  const byLine = [...rows].sort((a, b) => a.line - b.line);
  const sampleRows = byLine.length > 10 ? [...byLine.slice(0, 5), ...byLine.slice(-5)] : byLine;
  const preview: PosPreview = {
    ok: errors.length === 0 && newCount + updCount > 0,
    kind,
    kindLabel: kind ? KIND_LABEL[kind] : "알 수 없음",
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
    unitLabel: kind === "pos_category" ? "파일 행 (일×분류)" : "파일 행 (일)",
    sumLabel: kind === "pos_category" ? "순매출 합계" : "총매출 합계",
    changeBasis: kind === "pos_category" ? "순매출" : "총매출",
    sampleAlign: kind === "pos_category" ? ["l", "l", "l", "r", "r", "r"] : ["l", "l", "r", "r", "r", "r", "r", "r"],
    salesSum:
      kind === "pos_category" ? p.category.reduce((s, r) => s + r.net_sales, 0) : p.payment.reduce((s, r) => s + r.total_sales, 0),
    changes: changes.slice(0, 20),
    errors: errors.slice(0, 50),
    warnings,
    sampleHead:
      kind === "pos_category"
        ? ["파일 행", "일자", "대분류", "총매출", "할인", "순매출"]
        : ["파일 행", "일자", "객수", "총매출", "카드", "현금", "지역화폐", "배달"],
    sample:
      kind === "pos_category"
        ? (sampleRows as CategoryRow[]).map((r) => [String(r.line), r.sales_date, CAT_NAME[r.category_code], n(r.gross_sales), n(r.discount_amount), n(r.net_sales)])
        : (sampleRows as PaymentRow[]).map((r) => [
            String(r.line),
            r.sales_date,
            n(r.customer_count),
            n(r.total_sales),
            n(r.card_sales),
            n(r.cash_sales),
            n(r.local_currency_sales),
            n(r.delivery_sales),
          ]),
  };
  if (rows.length && newCount + updCount === 0 && errors.length === 0)
    preview.warnings.unshift({ line: null, message: "모든 값이 이미 같습니다. 새로 반영할 내용이 없습니다." });

  return { preview, rows, file, bytes, sha, supabase, kind } as const;
}

export async function previewPos(fd: FormData): Promise<{ error: string } | { preview: PosPreview }> {
  const r = await analyze(fd);
  if ("error" in r) return { error: r.error! };
  return { preview: r.preview };
}

export async function commitPos(fd: FormData): Promise<PosCommitResult> {
  const r = await analyze(fd);
  if ("error" in r) return { ok: false, message: r.error! };
  const { preview, rows, file, bytes, sha, supabase, kind } = r;
  if (!preview.ok || !kind) return { ok: false, message: "검사에서 오류가 있어 올릴 수 없습니다. 미리보기를 다시 확인하세요." };

  const ext = (file.name.match(/\.(xlsx|xls|csv)$/i)?.[1] ?? "bin").toLowerCase();
  const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15);
  const path = `pos/${preview.storeCode}/${kind}/${stamp}_${sha.slice(0, 12)}.${ext}`;
  const up = await supabase.storage.from("uploads").upload(path, bytes, { contentType: file.type || "application/octet-stream" });
  if (up.error) return { ok: false, message: `원본 파일 보관에 실패했습니다: ${up.error.message}` };

  const payload = rows.map((row) => {
    const { line, ...rest } = row;
    void line;
    return rest;
  });
  const { data, error } = await supabase.rpc(kind === "pos_payment" ? "upload_pos_payment" : "upload_pos_category", {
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
