"use server";

import { refresh } from "next/cache";
import { createClient } from "@/lib/supabase/server";

export type ClassifyState = { ok: boolean; message: string | null; counterparty?: string };

/** ILIKE 패턴용: % _ \ 를 문자 그대로 매칭하도록 이스케이프 */
const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => "\\" + c);

/**
 * 미분류 거래 묶음(같은 거래처) 분류 확정.
 * 로그인 사용자 권한으로 실행 → RLS(finance_classify)·컬럼 권한이 그대로 적용된다.
 */
export async function classifyGroup(_prev: ClassifyState, formData: FormData): Promise<ClassifyState> {
  const counterparty = String(formData.get("counterparty") ?? "");
  const category = String(formData.get("category_code") ?? "");
  const vendorRaw = String(formData.get("vendor_id") ?? "");
  const direction = String(formData.get("direction") ?? "any");
  const saveRule = formData.get("save_rule") === "on";
  const vendorId = vendorRaw ? Number(vendorRaw) : null;

  if (!counterparty || !category) return { ok: false, message: "분류를 선택하세요.", counterparty };
  if (category.startsWith("cogs_") && !vendorId) {
    return { ok: false, message: "매입 분류는 매입처를 함께 선택하세요.", counterparty };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("bank_transactions")
    .update({
      category_code: category,
      vendor_id: category.startsWith("cogs_") ? vendorId : null,
      classified_by: "manual",
      classified_at: new Date().toISOString(),
    })
    .eq("counterparty", counterparty)
    .is("category_code", null)
    .select("id");
  if (error) return { ok: false, message: `저장 실패: ${error.message}`, counterparty };
  const updated = data?.length ?? 0;
  if (updated === 0) return { ok: false, message: "저장 권한이 없거나 이미 분류된 거래입니다.", counterparty };

  let ruleNote = "";
  if (saveRule) {
    const { error: ruleErr } = await supabase.from("classification_rules").insert({
      priority: 40,
      match_field: "counterparty",
      pattern: likeEscape(counterparty),
      direction: ["in", "out"].includes(direction) ? direction : "any",
      category_code: category,
      vendor_id: category.startsWith("cogs_") ? vendorId : null,
      note: "경리 화면에서 추가",
    });
    ruleNote = ruleErr ? ` (규칙 저장 실패: ${ruleErr.message})` : " · 다음부터 자동 분류";
  }

  refresh();
  return { ok: true, message: `${counterparty} ${updated}건 분류 완료${ruleNote}`, counterparty };
}

/* ===================================================================== 거래 검색 · 개별 재분류 */
export type TxFilter = {
  q: string; // 거래처·적요·메모 검색어
  from: string; // YYYY-MM-DD
  to: string;
  category: string; // "" 전체 | "__none" 미분류 | 계정 코드
  dir: "all" | "in" | "out";
  amount: string; // 정확한 금액(원)
};
export type TxRow = {
  id: number;
  tx_datetime: string;
  account_alias: string;
  store_code: string;
  description: string;
  counterparty: string;
  deposit: number;
  withdrawal: number;
  memo: string | null;
  category_code: string | null;
  vendor_id: number | null;
  vendor_name: string | null;
  classified_by: string | null;
  transfer_group: number | null;
};
export type TxSearchResult = { ok: boolean; rows: TxRow[]; message: string | null; limited: boolean };

const TX_LIMIT = 100;
const TX_COLS =
  "id, tx_datetime, account_alias, store_code, description, counterparty, deposit, withdrawal, memo, category_code, vendor_id, vendor_name, classified_by, transfer_group";
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

function toRow(r: Record<string, unknown>): TxRow {
  return {
    id: Number(r.id),
    tx_datetime: String(r.tx_datetime),
    account_alias: String(r.account_alias),
    store_code: String(r.store_code),
    description: String(r.description ?? ""),
    counterparty: String(r.counterparty ?? ""),
    deposit: Number(r.deposit ?? 0),
    withdrawal: Number(r.withdrawal ?? 0),
    memo: (r.memo as string | null) ?? null,
    category_code: (r.category_code as string | null) ?? null,
    vendor_id: r.vendor_id == null ? null : Number(r.vendor_id),
    vendor_name: (r.vendor_name as string | null) ?? null,
    classified_by: (r.classified_by as string | null) ?? null,
    transfer_group: r.transfer_group == null ? null : Number(r.transfer_group),
  };
}

/** 통장 거래 검색 (최신순 최대 100건). 로그인 사용자 RLS 적용 */
export async function searchTransactions(f: TxFilter): Promise<TxSearchResult> {
  const supabase = await createClient();
  let query = supabase.from("v_bank_tx").select(TX_COLS).order("tx_datetime", { ascending: false }).limit(TX_LIMIT + 1);

  // PostgREST or() 문법 문자(쉼표·괄호·따옴표·와일드카드)는 검색어에서 제거
  const q = f.q.replace(/[,()*%"\\:]/g, " ").trim();
  if (q) query = query.or(`counterparty.ilike.*${q}*,description.ilike.*${q}*,memo.ilike.*${q}*`);
  if (isDate(f.from)) query = query.gte("tx_date", f.from);
  if (isDate(f.to)) query = query.lte("tx_date", f.to);
  if (f.category === "__none") query = query.is("category_code", null);
  else if (/^[a-z_]+$/.test(f.category)) query = query.eq("category_code", f.category);
  if (f.dir === "in") query = query.gt("deposit", 0);
  if (f.dir === "out") query = query.gt("withdrawal", 0);
  const amt = Number(f.amount.replace(/[^\d]/g, ""));
  if (amt > 0) query = query.or(`deposit.eq.${amt},withdrawal.eq.${amt}`);

  const { data, error } = await query;
  if (error) return { ok: false, rows: [], message: `검색 실패: ${error.message}`, limited: false };
  const rows = (data ?? []).map(toRow);
  return { ok: true, rows: rows.slice(0, TX_LIMIT), message: null, limited: rows.length > TX_LIMIT };
}

export type ReclassifyResult = { ok: boolean; message: string; row?: TxRow };

/** 거래 1건 재분류 (수동). 내부이체로 자동 매칭된 거래는 짝이 깨지므로 막는다 */
export async function reclassifyTransaction(input: {
  id: number;
  category_code: string;
  vendor_id: number | null;
  memo: string;
}): Promise<ReclassifyResult> {
  const { id, category_code: cat } = input;
  if (!Number.isInteger(id) || !/^[a-z_]+$/.test(cat)) return { ok: false, message: "분류를 선택하세요." };
  if (cat === "internal") return { ok: false, message: "내부이체는 ETL이 짝을 맞춰 자동 지정합니다. 직접 지정할 수 없습니다." };
  if (cat.startsWith("cogs_") && !input.vendor_id) return { ok: false, message: "매입 분류는 매입처를 함께 선택하세요." };

  const supabase = await createClient();
  const { data: cur, error: e1 } = await supabase.from("bank_transactions").select("transfer_group").eq("id", id).maybeSingle();
  if (e1 || !cur) return { ok: false, message: "거래를 찾을 수 없거나 권한이 없습니다." };
  if (cur.transfer_group != null) return { ok: false, message: "내부이체로 매칭된 거래는 변경할 수 없습니다." };

  const { data, error } = await supabase
    .from("bank_transactions")
    .update({
      category_code: cat,
      vendor_id: cat.startsWith("cogs_") ? input.vendor_id : null,
      memo: input.memo.trim().slice(0, 200) || null,
      classified_by: "manual",
      classified_at: new Date().toISOString(),
    })
    .eq("id", id)
    .select("id");
  if (error) return { ok: false, message: `저장 실패: ${error.message}` };
  if (!data?.length) return { ok: false, message: "수정 권한이 없습니다 (경영관리·경리만 가능)." };

  const { data: row } = await supabase.from("v_bank_tx").select(TX_COLS).eq("id", id).single();
  refresh();
  return { ok: true, message: "저장했습니다.", row: row ? toRow(row) : undefined };
}
