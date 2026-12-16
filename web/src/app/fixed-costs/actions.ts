"use server";

import { refresh } from "next/cache";
import { createClient } from "@/lib/supabase/server";

export type FixedCostInput = {
  id: number | null;
  store_code: string;
  account_id: number | null;
  name: string;
  category_code: string;
  counterparty: string;
  amount: number;
  pay_day: number;
  is_variable: boolean;
  note: string;
  add_rule: boolean;
};
export type FixedCostResult = { ok: boolean; message: string };

const fmt = (n: number) => n.toLocaleString("ko-KR");
const MISSING = "고정비 관리 기능이 아직 DB에 없습니다. supabase/migrations/20261216000015_fixed_cost_admin.sql 을 SQL Editor 에서 실행하세요.";

/** 고정비 등록·수정. 검증·권한·분류 규칙은 DB 함수(save_fixed_cost)가 한 트랜잭션으로 처리 */
export async function saveFixedCost(v: FixedCostInput): Promise<FixedCostResult> {
  if (!v.name.trim()) return { ok: false, message: "항목명을 입력하세요." };
  if (!v.counterparty.trim()) return { ok: false, message: "통장 적요명을 입력하세요." };
  if (!v.account_id) return { ok: false, message: "출금 계좌를 고르세요." };
  if (!Number.isFinite(v.amount) || v.amount <= 0) return { ok: false, message: "기준 금액을 입력하세요." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("save_fixed_cost", {
    p_id: v.id,
    p_store: v.store_code,
    p_account_id: v.account_id,
    p_name: v.name,
    p_category: v.category_code,
    p_counterparty: v.counterparty,
    p_amount: Math.round(v.amount),
    p_pay_day: v.pay_day,
    p_is_variable: v.is_variable,
    p_note: v.note,
    p_add_rule: v.add_rule,
  });
  if (error) {
    const missing = error.message.includes("save_fixed_cost") && (error.message.includes("schema cache") || error.message.includes("does not exist"));
    return { ok: false, message: missing ? MISSING : error.message };
  }
  const r = data as { paid_rows: number; rule_id: number | null; classified: number; rules_updated: number; tx_recategorized: number };
  const parts = [v.id ? `'${v.name.trim()}' 정보를 바꿨습니다.` : `'${v.name.trim()}'을(를) 고정비로 등록했습니다.`];
  parts.push(r.paid_rows > 0 ? `이 계좌·적요명으로 나간 출금 ${fmt(r.paid_rows)}건이 지급 내역으로 잡힙니다.` : "아직 이 계좌·적요명으로 나간 출금이 없습니다 — 적요명이 통장과 똑같은지 확인하세요.");
  if (r.rule_id) parts.push(`출금 분류 규칙을 추가했고 ${fmt(r.classified)}건이 분류됐습니다.`);
  if (r.tx_recategorized > 0) parts.push(`출금 ${fmt(r.tx_recategorized)}건의 계정을 바꿨습니다.`);
  refresh();
  return { ok: true, message: parts.join(" ") };
}

/** 해지·다시 사용. 해지하면 지급 예정에서 빠지고 지난 지급 내역은 남는다 */
export async function setFixedCostActive(id: number, active: boolean): Promise<FixedCostResult> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("set_fixed_cost_active", { p_id: id, p_active: active });
  if (error) return { ok: false, message: error.message };
  refresh();
  if (!(data as { changed: boolean }).changed) return { ok: true, message: "이미 그 상태입니다." };
  return {
    ok: true,
    message: active ? "다시 사용합니다. 다음 지급일부터 지급 예정에 나옵니다." : "해지했습니다. 지급 예정에서 빠지고, 지난 지급 내역은 그대로 남습니다.",
  };
}
