import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAll } from "@/lib/dashboard-data";

/* ------------------------------------------------------------------ 타입 */
export type Category = { code: string; name: string; grp: string; flow: "in" | "out" | "both" };
export type Vendor = { id: number; name: string; category: string; bank_label: string };

export type UnclassifiedGroup = {
  counterparty: string;
  direction: "in" | "out" | "any";
  tx_count: number;
  total_in: number;
  total_out: number;
  first_date: string;
  last_date: string;
  store_codes: string[];
  sample_description: string;
  suggested_category: string | null;
  suggested_vendor_id: number | null;
  suggest_source: "manual" | "vendor" | null;
  txs: UnclassifiedTx[];
};
export type UnclassifiedTx = {
  id: number;
  tx_datetime: string;
  account_alias: string;
  description: string;
  deposit: number;
  withdrawal: number;
};

export type CardFeeRow = {
  store_code: string;
  card_company: string;
  card_company_name: string;
  month: string;
  approved_amount: number;
  settled_sales: number;
  fee_amount: number;
  contract_rate: number;
  fee_excess: number;
  n_ok: number;
  n_pending: number;
  n_missing: number;
  n_late: number;
  n_fee_mismatch: number;
  n_amount_mismatch: number;
};
export type CardException = {
  store_code: string;
  approval_date: string;
  card_company_name: string;
  net_amount: number;
  expected_deposit_date: string;
  deposit_date: string | null;
  status: "missing" | "late" | "amount_mismatch";
};
export type ReceiptRow = {
  store_code: string;
  channel: "cash" | "local_currency" | "delivery";
  week_start: string;
  expected_amount: number;
  actual_amount: number;
  diff: number;
  diff_rate: number | null;
};
export type PaymentRow = {
  kind: "vendor" | "fixed" | "payroll";
  store_code: string;
  pay_date: string;
  payee: string;
  category_code: string;
  amount: number;
  doc_count: number;
  is_estimate: boolean;
};
export type FixedCostRow = {
  fixed_cost_id: number;
  store_code: string;
  name: string;
  category_code: string;
  base_amount: number;
  month: string;
  paid_amount: number;
  ly_paid_amount: number | null;
  yoy_ratio: number | null;
  is_abnormal: boolean | null;
};
export type TransferRow = {
  month: string;
  from_alias: string;
  from_store: string;
  to_alias: string;
  to_store: string;
  times: number;
  amount: number;
};

export type FinanceData = {
  asOf: string;
  categories: Category[];
  vendors: Vendor[];
  unclassified: UnclassifiedGroup[];
  cardFee: CardFeeRow[];
  cardExceptions: CardException[];
  receipts: ReceiptRow[];
  payments: PaymentRow[];
  fixedCosts: FixedCostRow[];
  transfers: TransferRow[];
};

const n = (v: unknown) => Number(v ?? 0);
const nn = (v: unknown) => (v == null ? null : Number(v));

/* ------------------------------------------------------------------ 조회 */
export async function getFinanceData(sb: SupabaseClient): Promise<FinanceData> {
  const [kpi, categories, vendors, groups, txs, cardFee, cardEx, receipts, payments, fixedCosts, transfers] =
    await Promise.all([
      sb.from("v_kpi_summary").select("as_of").single(),
      sb.from("account_categories").select("code, name, grp, flow").order("sort_order"),
      sb.from("vendors").select("id, name, category, bank_label").order("id"),
      sb.from("v_unclassified_groups").select("*").order("total_out", { ascending: false }),
      fetchAll<Record<string, unknown>>((f, t) =>
        sb
          .from("v_bank_tx")
          .select("id, tx_datetime, account_alias, description, counterparty, deposit, withdrawal")
          .is("category_code", null)
          .order("tx_datetime", { ascending: false })
          .range(f, t),
      ),
      fetchAll<Record<string, unknown>>((f, t) => sb.from("v_card_fee_monthly").select("*").order("month").range(f, t)),
      sb
        .from("v_card_reconciliation")
        .select("store_code, approval_date, card_company_name, net_amount, expected_deposit_date, deposit_date, status")
        .in("status", ["missing", "late", "amount_mismatch"])
        .order("approval_date", { ascending: false }),
      fetchAll<Record<string, unknown>>(
        (f, t) => sb.from("v_receipt_reconciliation").select("*").order("week_start").range(f, t),
        2,
      ),
      sb.from("v_payment_schedule").select("*").order("pay_date"),
      fetchAll<Record<string, unknown>>(
        (f, t) =>
          sb
            .from("v_fixed_cost_check")
            .select("fixed_cost_id, store_code, name, category_code, base_amount, month, paid_amount, ly_paid_amount, yoy_ratio, is_abnormal")
            .order("fixed_cost_id")
            .order("month")
            .range(f, t),
        2,
      ),
      sb.from("v_transfer_flow").select("month, from_alias, from_store, to_alias, to_store, times, amount"),
    ]);

  for (const r of [kpi, categories, vendors, groups, cardEx, payments, transfers]) {
    if (r.error) throw new Error(r.error.message);
  }

  // 미분류 거래를 거래처별로 묶어 그룹에 붙임
  const txByCp = new Map<string, UnclassifiedTx[]>();
  for (const r of txs) {
    const cp = String(r.counterparty);
    const list = txByCp.get(cp) ?? [];
    list.push({
      id: n(r.id),
      tx_datetime: String(r.tx_datetime),
      account_alias: String(r.account_alias),
      description: String(r.description ?? ""),
      deposit: n(r.deposit),
      withdrawal: n(r.withdrawal),
    });
    txByCp.set(cp, list);
  }

  return {
    asOf: String(kpi.data!.as_of),
    categories: (categories.data ?? []) as Category[],
    vendors: (vendors.data ?? []).map((v) => ({ ...v, id: n(v.id) })) as Vendor[],
    unclassified: (groups.data ?? []).map((g) => ({
      counterparty: String(g.counterparty),
      direction: g.direction,
      tx_count: n(g.tx_count),
      total_in: n(g.total_in),
      total_out: n(g.total_out),
      first_date: g.first_date,
      last_date: g.last_date,
      store_codes: g.store_codes ?? [],
      sample_description: g.sample_description ?? "",
      suggested_category: g.suggested_category,
      suggested_vendor_id: nn(g.suggested_vendor_id),
      suggest_source: g.suggest_source,
      txs: txByCp.get(String(g.counterparty)) ?? [],
    })),
    cardFee: cardFee.map((r) => ({
      store_code: String(r.store_code),
      card_company: String(r.card_company),
      card_company_name: String(r.card_company_name),
      month: String(r.month),
      approved_amount: n(r.approved_amount),
      settled_sales: n(r.settled_sales),
      fee_amount: n(r.fee_amount),
      contract_rate: n(r.contract_rate),
      fee_excess: n(r.fee_excess),
      n_ok: n(r.n_ok),
      n_pending: n(r.n_pending),
      n_missing: n(r.n_missing),
      n_late: n(r.n_late),
      n_fee_mismatch: n(r.n_fee_mismatch),
      n_amount_mismatch: n(r.n_amount_mismatch),
    })),
    cardExceptions: (cardEx.data ?? []).map((r) => ({ ...r, net_amount: n(r.net_amount) })) as CardException[],
    receipts: receipts.map((r) => ({
      store_code: String(r.store_code),
      channel: r.channel as ReceiptRow["channel"],
      week_start: String(r.week_start),
      expected_amount: n(r.expected_amount),
      actual_amount: n(r.actual_amount),
      diff: n(r.diff),
      diff_rate: nn(r.diff_rate),
    })),
    payments: (payments.data ?? []).map((r) => ({
      ...r,
      amount: n(r.amount),
      doc_count: n(r.doc_count),
    })) as PaymentRow[],
    fixedCosts: fixedCosts.map((r) => ({
      fixed_cost_id: n(r.fixed_cost_id),
      store_code: String(r.store_code),
      name: String(r.name),
      category_code: String(r.category_code),
      base_amount: n(r.base_amount),
      month: String(r.month),
      paid_amount: n(r.paid_amount),
      ly_paid_amount: nn(r.ly_paid_amount),
      yoy_ratio: nn(r.yoy_ratio),
      is_abnormal: r.is_abnormal as boolean | null,
    })),
    transfers: (transfers.data ?? []).map((r) => ({ ...r, times: n(r.times), amount: n(r.amount) })) as TransferRow[],
  };
}
