"use server";

import { refresh } from "next/cache";
import { createClient } from "@/lib/supabase/server";

export type VendorInput = {
  id: number | null;
  name: string;
  bank_label: string;
  biz_no: string;
  category: string;
  tax_type: "taxable" | "exempt";
  payment_cycle: "weekly" | "semimonthly" | "monthly";
  payment_day: number | null;
  add_rule: boolean;
};
export type VendorResult = { ok: boolean; message: string; id?: number };

const fmt = (n: number) => n.toLocaleString("ko-KR");

/** 매입처 등록·수정. 검증·권한·연결 작업은 DB 함수(save_vendor)가 한 트랜잭션으로 처리 */
export async function saveVendor(v: VendorInput): Promise<VendorResult> {
  const digits = v.biz_no.replace(/\D/g, "");
  if (!v.name.trim()) return { ok: false, message: "상호를 입력하세요." };
  if (!v.bank_label.trim()) return { ok: false, message: "통장 표시명을 입력하세요." };
  if (digits.length !== 10) return { ok: false, message: "사업자등록번호는 숫자 10자리입니다." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("save_vendor", {
    p_id: v.id,
    p_name: v.name,
    p_bank_label: v.bank_label,
    p_biz_no: digits,
    p_category: v.category,
    p_tax_type: v.tax_type,
    p_payment_cycle: v.payment_cycle,
    p_payment_day: v.payment_cycle === "semimonthly" ? null : v.payment_day,
    p_add_rule: v.add_rule,
  });
  if (error) {
    const missing = error.message.includes("save_vendor") && (error.message.includes("schema cache") || error.message.includes("does not exist"));
    return {
      ok: false,
      message: missing
        ? "매입처 등록 기능이 아직 DB에 없습니다. supabase/migrations/20261216000014_vendor_admin.sql 을 SQL Editor 에서 실행하세요."
        : error.message,
    };
  }
  const r = data as { id: number; relinked: number; rule_id: number | null; classified: number; tx_recategorized: number };
  const parts = [v.id ? `'${v.name.trim()}' 정보를 바꿨습니다.` : `'${v.name.trim()}'을(를) 매입처로 등록했습니다.`];
  if (r.relinked > 0) parts.push(`세금계산서 ${fmt(r.relinked)}건을 연결했습니다.`);
  if (r.rule_id) parts.push(`출금 분류 규칙을 추가했고 통장 출금 ${fmt(r.classified)}건이 분류됐습니다.`);
  if (r.tx_recategorized > 0) parts.push(`출금 ${fmt(r.tx_recategorized)}건의 계정을 새 품목군으로 바꿨습니다.`);
  refresh();
  return { ok: true, message: parts.join(" "), id: r.id };
}

/** 사용 중지·재개. 과거 연결은 유지하고 분류 규칙만 멈추거나 되살린다 */
export async function setVendorActive(id: number, active: boolean): Promise<VendorResult> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("set_vendor_active", { p_id: id, p_active: active });
  if (error) return { ok: false, message: error.message };
  const r = data as { changed: boolean; rules: number };
  refresh();
  if (!r.changed) return { ok: true, message: "이미 그 상태입니다." };
  return {
    ok: true,
    message: active
      ? `사용을 다시 시작했습니다.${r.rules ? ` 분류 규칙 ${r.rules}개도 다시 켰습니다.` : ""}`
      : `사용 중지했습니다. 지난 거래 연결은 그대로 두고${r.rules ? ` 분류 규칙 ${r.rules}개만` : " 새 출금 자동 분류만"} 멈췄습니다.`,
  };
}
