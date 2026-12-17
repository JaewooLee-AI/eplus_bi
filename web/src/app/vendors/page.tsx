import type { Metadata } from "next";
import { io } from "next/cache";
import { Suspense } from "react";
import { getViewer } from "@/lib/viewer";
import { NoAccess, TopBar } from "@/components/ui/TopBar";
import { IconVendors } from "@/components/ui/Icons";
import { MasterTabs } from "@/components/vendors/MasterTabs";
import { VendorAdmin, type Candidate, type BankName, type VendorLog, type VendorRow } from "@/components/vendors/VendorAdmin";

export const metadata: Metadata = { title: "매입처 관리 · E플러스마트 BI" };

export default function VendorsPage() {
  return (
    <main className="mx-auto max-w-7xl px-4 pt-4 pb-16 sm:px-6">
      <Suspense fallback={<p className="mt-10 text-center text-sm text-ink-2">매입처를 불러오는 중…</p>}>
        <Vendors />
      </Suspense>
    </main>
  );
}

const fmtTime = (s: string | null) =>
  s
    ? new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(s))
    : "";

async function Vendors() {
  await io();
  const { supabase, user, profile, canViewFinance } = await getViewer();
  if (!canViewFinance || !profile) {
    return (
      <>
        <TopBar active="/vendors" name={profile?.display_name ?? user.email ?? ""} role={profile?.role} asOf={null} showNav={false} />
        <NoAccess title="매입처 관리 화면" role={profile?.role} />
      </>
    );
  }
  const canEdit = profile.role === "owner" || profile.role === "finance";

  const [ovRes, candRes, bankRes, logRes, asOfRes] = await Promise.all([
    supabase.from("v_vendor_overview").select("*").order("category").order("name"),
    supabase.from("v_vendor_candidates").select("*").order("total_amount", { ascending: false }).limit(200),
    supabase.from("v_unclassified_groups").select("counterparty, tx_count, total_out, last_date").eq("direction", "out").order("total_out", { ascending: false }).limit(300),
    supabase.from("vendor_admin_log").select("*").order("at", { ascending: false }).limit(30),
    supabase.rpc("data_as_of"),
  ]);
  const asOf = (asOfRes.data as string | null) ?? null;

  if (ovRes.error) {
    const m = ovRes.error.message;
    return (
      <>
        <TopBar active="/vendors" name={profile.display_name} role={profile.role} asOf={asOf} />
        <section className="demo-card mt-6 rounded-2xl border border-hairline p-6">
          <h1 className="text-lg font-bold text-ink">매입처를 불러오지 못했습니다</h1>
          <p className="mt-2 text-sm text-ink-2">
            {m.includes("does not exist") || m.includes("schema cache")
              ? "매입처 관리용 뷰가 아직 없습니다. supabase/migrations/20261216000014_vendor_admin.sql 을 SQL Editor 에서 실행하세요."
              : m}
          </p>
        </section>
      </>
    );
  }

  const vendors: VendorRow[] = (ovRes.data ?? []).map((r) => ({
    id: r.id,
    name: r.name,
    bank_label: r.bank_label,
    biz_no: r.biz_no,
    category: r.category,
    tax_type: r.tax_type,
    payment_cycle: r.payment_cycle,
    payment_day: r.payment_day,
    is_active: r.is_active,
    invoice_count: Number(r.invoice_count ?? 0),
    invoice_amount_90d: Number(r.invoice_amount_90d ?? 0),
    last_issue_date: r.last_issue_date,
    stores: r.stores ?? [],
    paid_90d: Number(r.paid_90d ?? 0),
    last_paid_date: r.last_paid_date,
    rule_count: Number(r.rule_count ?? 0),
  }));
  const candidates: Candidate[] = (candRes.data ?? []).map((r) => ({
    biz_no: r.biz_no,
    name: r.name,
    item_name: r.item_name,
    has_tax_invoice: r.has_tax_invoice,
    has_invoice: r.has_invoice,
    invoice_count: Number(r.invoice_count),
    total_amount: Number(r.total_amount),
    first_date: r.first_date,
    last_date: r.last_date,
    stores: r.stores ?? [],
  }));
  const bankNames: BankName[] = (bankRes.data ?? []).map((r) => ({
    name: r.counterparty,
    count: Number(r.tx_count),
    total: Number(r.total_out),
    last: r.last_date,
  }));
  const nameOf = new Map(vendors.map((v) => [v.id, v.name]));
  const log: VendorLog[] = (logRes.data ?? []).map((l) => ({
    id: l.id,
    vendor: (l.after?.name as string | undefined) ?? nameOf.get(l.vendor_id) ?? `#${l.vendor_id}`,
    action: l.action,
    before: l.before,
    after: l.after,
    note: l.note,
    by: l.by_email,
    at: fmtTime(l.at),
  }));

  return (
    <>
      <TopBar active="/vendors" name={profile.display_name} role={profile.role} asOf={asOf} />
      <MasterTabs active="vendors" />
      <section className="mt-4 flex items-start gap-3">
        <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-cyan-500 text-white shadow-sm">
          <IconVendors className="size-4" />
        </span>
        <div>
          <h1 className="text-xl font-bold tracking-tight text-ink">매입처 관리</h1>
          <p className="mt-1 text-sm leading-relaxed text-ink-2">
            세금계산서를 보내는 매입처를 등록하면, 그 사업자번호로 들어온 세금계산서가 매입처에 연결되어 매입 원가·지급 예정·지급 대사에 잡힙니다.
            통장 표시명을 함께 적으면 그 이름으로 나간 출금도 매입으로 자동 분류됩니다.
          </p>
        </div>
      </section>
      <VendorAdmin vendors={vendors} candidates={candidates} bankNames={bankNames} log={log} canEdit={canEdit} />
    </>
  );
}
