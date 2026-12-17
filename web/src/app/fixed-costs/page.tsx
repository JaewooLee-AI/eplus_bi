import type { Metadata } from "next";
import { io } from "next/cache";
import { Suspense } from "react";
import { getViewer } from "@/lib/viewer";
import { STORE_NAME } from "@/lib/stores";
import { NoAccess, TopBar } from "@/components/ui/TopBar";
import { IconVendors } from "@/components/ui/Icons";
import { MasterTabs } from "@/components/vendors/MasterTabs";
import {
  FixedCostAdmin,
  type Account,
  type Category,
  type FcCandidate,
  type FcLog,
  type FcRow,
  type PaidMonth,
  type Rule,
} from "@/components/vendors/FixedCostAdmin";

export const metadata: Metadata = { title: "고정비 관리 · E플러스마트 BI" };

export default function FixedCostsPage() {
  return (
    <main className="mx-auto max-w-7xl px-4 pt-4 pb-16 sm:px-6">
      <Suspense fallback={<p className="mt-10 text-center text-sm text-ink-2">고정비를 불러오는 중…</p>}>
        <FixedCosts />
      </Suspense>
    </main>
  );
}

const fmtTime = (s: string | null) =>
  s
    ? new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(s))
    : "";

async function FixedCosts() {
  await io();
  const { supabase, user, profile, canViewFinance } = await getViewer();
  if (!canViewFinance || !profile) {
    return (
      <>
        <TopBar active="/fixed-costs" name={profile?.display_name ?? user.email ?? ""} role={profile?.role} asOf={null} showNav={false} />
        <NoAccess title="고정비 관리 화면" role={profile?.role} />
      </>
    );
  }
  const canEdit = profile.role === "owner" || profile.role === "finance";
  const asOf = ((await supabase.rpc("data_as_of")).data as string | null) ?? null;
  const from = asOf ? `${Number(asOf.slice(0, 4)) - 1}-${asOf.slice(5, 7)}-01` : "2000-01-01";

  const [fcRes, acctRes, catRes, paidRes, candRes, ruleRes, logRes] = await Promise.all([
    supabase.from("fixed_costs").select("*").order("store_code").order("pay_day").order("id"),
    supabase.from("bank_accounts").select("id, store_code, alias, purpose").order("id"),
    supabase.from("account_categories").select("code, name, grp, flow").in("grp", ["opex", "non_operating"]).eq("flow", "out").order("sort_order"),
    supabase.from("v_fixed_cost_check").select("fixed_cost_id, month, paid_amount, yoy_ratio, is_abnormal").gte("month", from).limit(2000),
    supabase.from("v_fixed_cost_candidates").select("*").order("avg_amount", { ascending: false }).limit(100),
    supabase.from("classification_rules").select("pattern, direction, match_field, category_code, priority, id, is_active").eq("is_active", true),
    supabase.from("fixed_cost_admin_log").select("*").order("at", { ascending: false }).limit(30),
  ]);

  if (fcRes.error) {
    return (
      <>
        <TopBar active="/fixed-costs" name={profile.display_name} role={profile.role} asOf={asOf} />
        <section className="demo-card mt-6 rounded-2xl border border-hairline p-6">
          <h1 className="text-lg font-bold text-ink">고정비를 불러오지 못했습니다</h1>
          <p className="mt-2 text-sm text-ink-2">{fcRes.error.message}</p>
        </section>
      </>
    );
  }
  const migrated = fcRes.data?.[0] ? "is_active" in fcRes.data[0] : !candRes.error;

  const rows: FcRow[] = (fcRes.data ?? []).map((r) => ({
    id: r.id,
    store_code: r.store_code,
    account_id: r.account_id,
    name: r.name,
    category_code: r.category_code,
    counterparty: r.counterparty,
    amount: Number(r.amount),
    pay_day: r.pay_day,
    is_variable: r.is_variable,
    is_active: r.is_active !== false,
    note: r.note ?? "",
  }));
  const accounts: Account[] = (acctRes.data ?? []).map((a) => ({ id: a.id, store_code: a.store_code, alias: a.alias, purpose: a.purpose }));
  const categories: Category[] = (catRes.data ?? [])
    .filter((c) => !["payroll", "social_ins"].includes(c.code))
    .map((c) => ({ code: c.code, name: c.name, grp: c.grp }));
  const paid: PaidMonth[] = (paidRes.data ?? []).map((p) => ({
    id: p.fixed_cost_id,
    month: String(p.month).slice(0, 7),
    amount: Number(p.paid_amount),
    yoy: p.yoy_ratio == null ? null : Number(p.yoy_ratio),
    abnormal: !!p.is_abnormal,
  }));
  const candidates: FcCandidate[] = (candRes.data ?? []).map((c) => ({
    account_id: c.account_id,
    counterparty: c.counterparty,
    store_code: c.store_code,
    account_alias: c.account_alias,
    months: Number(c.months),
    tx_count: Number(c.tx_count),
    avg_amount: Number(c.avg_amount),
    min_amount: Number(c.min_amount),
    max_amount: Number(c.max_amount),
    last_amount: Number(c.last_amount ?? c.avg_amount),
    usual_day: Number(c.usual_day),
    category_code: c.category_code,
    last_date: c.last_date,
  }));
  const rules: Rule[] = (ruleRes.data ?? [])
    .filter((r) => r.match_field === "counterparty" && r.direction !== "in")
    .sort((a, b) => a.priority - b.priority || a.id - b.id)
    .map((r) => ({ pattern: r.pattern, category_code: r.category_code }));
  const nameOf = new Map(rows.map((r) => [r.id, `${r.name}`]));
  const log: FcLog[] = (logRes.data ?? []).map((l) => ({
    id: l.id,
    item: l.after ? `${STORE_NAME[String(l.after.store_code)] ?? ""} ${l.after.name ?? ""}`.trim() : (nameOf.get(l.fixed_cost_id) ?? `#${l.fixed_cost_id}`),
    action: l.action,
    before: l.before,
    after: l.after,
    note: l.note,
    by: l.by_email,
    at: fmtTime(l.at),
  }));

  return (
    <>
      <TopBar active="/fixed-costs" name={profile.display_name} role={profile.role} asOf={asOf} />
      <MasterTabs active="fixed" />
      <section className="mt-4 flex items-start gap-3">
        <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-cyan-500 text-white shadow-sm">
          <IconVendors className="size-4" />
        </span>
        <div>
          <h1 className="text-xl font-bold tracking-tight text-ink">고정비 관리</h1>
          <p className="mt-1 text-sm leading-relaxed text-ink-2">
            매달 정해진 날 나가는 임대료·관리비·공과금·통신·용역 등을 관리합니다. 여기 등록된 항목이 경리 화면의 「고정비 점검」(전년 대비 급증)과 「지급
            예정」에 쓰입니다. 지급 내역은 <b>출금 계좌 + 통장 적요명</b>이 똑같은 출금으로 찾습니다.
          </p>
        </div>
      </section>
      {!migrated && (
        <p role="alert" className="mt-3 rounded-xl border border-rose-300/70 bg-rose-50/70 p-3 text-sm font-medium text-critical dark:border-rose-500/30 dark:bg-rose-950/30">
          ⚠ 고정비 등록·해지 기능이 아직 DB에 없습니다. supabase/migrations/20261216000015_fixed_cost_admin.sql 을 SQL Editor 에서 실행하세요.
        </p>
      )}
      <FixedCostAdmin
        rows={rows}
        accounts={accounts}
        categories={categories}
        paid={paid}
        candidates={candidates}
        rules={rules}
        log={log}
        asOf={asOf}
        canEdit={canEdit && migrated}
      />
    </>
  );
}
