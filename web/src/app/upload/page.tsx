import type { Metadata } from "next";
import { io } from "next/cache";
import { Suspense } from "react";
import { getViewer } from "@/lib/viewer";
import { NoAccess, TopBar } from "@/components/ui/TopBar";
import { IconUpload } from "@/components/ui/Icons";
import Link from "next/link";
import { BankUpload, UploadHistory, type AccountOption, type BatchRow } from "@/components/upload/BankUpload";
import { StoreFileUpload, type StoreOption } from "@/components/upload/StoreFileUpload";

export const metadata: Metadata = { title: "데이터 업로드 · E플러스마트 BI" };

type Tab = "bank" | "pos" | "card" | "tax";

export default function UploadPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  return (
    <main className="mx-auto max-w-6xl px-4 pt-4 pb-16 sm:px-6">
      <Suspense fallback={<p className="mt-10 text-center text-sm text-ink-2">불러오는 중…</p>}>
        <UploadView searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

const fmtTime = (s: string | null) =>
  s
    ? new Intl.DateTimeFormat("ko-KR", {
        timeZone: "Asia/Seoul",
        year: "2-digit",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).format(new Date(s))
    : "—";

const KIND_LABEL: Record<string, string> = {
  bank: "은행",
  pos_payment: "POS 결제수단",
  pos_category: "POS 대분류",
  card_approval: "카드 승인",
  card_settlement: "카드 정산",
  tax_invoice: "세금계산서",
};

async function UploadView({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  await io();
  const { supabase, user, profile } = await getViewer();
  const t = (await searchParams).tab;
  const tab: Tab = t === "pos" || t === "card" || t === "tax" ? t : "bank";
  const canUpload = profile?.role === "owner" || profile?.role === "finance";

  if (!canUpload) {
    return (
      <>
        <TopBar active="/upload" name={profile?.display_name ?? user.email ?? ""} role={profile?.role} asOf={null} showNav={!!profile && profile.role !== "store_manager"} />
        <NoAccess title="데이터 업로드" role={profile?.role} />
      </>
    );
  }

  const [acctRes, storeRes, batchRes] = await Promise.all([
    supabase.from("bank_accounts").select("id, store_code, bank_name, account_no, alias").order("id"),
    supabase.from("stores").select("code, name, sort_order").neq("code", "HQ").order("sort_order"),
    supabase
      .from("upload_batches")
      .select("*")
      .order("uploaded_at", { ascending: false })
      .limit(50),
  ]);

  if (batchRes.error) {
    return (
      <>
        <TopBar active="/upload" name={profile!.display_name} role={profile!.role} asOf={null} />
        <section className="demo-card mt-6 rounded-2xl border border-hairline p-6">
          <h1 className="text-lg font-bold text-ink">업로드 기능을 불러오지 못했습니다</h1>
          <p className="mt-2 text-sm text-ink-2">
            {batchRes.error.message} — Supabase SQL Editor 에서 마이그레이션 009(bank_upload)·010(pos_upload)·011(card_upload)·012(tax_invoice_upload)을 실행했는지 확인하세요.
          </p>
        </section>
      </>
    );
  }

  const lastByAcct = new Map<number, string>();
  const lastByStore = new Map<string, StoreOption["last"]>();
  const last = async (table: string, col: string, filterCol: string, val: string | number, orderCol = col) => {
    const { data } = await supabase.from(table).select(col).eq(filterCol, val).order(orderCol, { ascending: false }).limit(1);
    return ((data?.[0] as Record<string, string> | undefined)?.[col] ?? null) as string | null;
  };
  await Promise.all([
    ...(tab === "bank" ? acctRes.data ?? [] : []).map(async (a) => {
      const d = await last("bank_transactions", "tx_date", "account_id", a.id as number, "tx_datetime");
      if (d) lastByAcct.set(a.id as number, d);
    }),
    ...(tab === "pos" ? storeRes.data ?? [] : []).map(async (s) => {
      const [payment, category] = await Promise.all([
        last("pos_daily_payment", "sales_date", "store_code", s.code as string),
        last("pos_daily_category", "sales_date", "store_code", s.code as string),
      ]);
      lastByStore.set(s.code as string, [
        { label: "결제수단별", date: payment },
        { label: "대분류별", date: category },
      ]);
    }),
    ...(tab === "card" ? storeRes.data ?? [] : []).map(async (s) => {
      const [appr, setl, dep] = await Promise.all([
        last("card_approvals", "approval_date", "store_code", s.code as string),
        last("card_settlements", "approval_date", "store_code", s.code as string),
        last("card_settlements", "deposit_date", "store_code", s.code as string),
      ]);
      lastByStore.set(s.code as string, [
        { label: "승인일", date: appr },
        { label: "정산 승인일", date: setl },
        { label: "입금일", date: dep },
      ]);
    }),
    ...(tab === "tax" ? storeRes.data ?? [] : []).map(async (s) => {
      const d = await last("tax_invoices", "issue_date", "store_code", s.code as string);
      lastByStore.set(s.code as string, [{ label: "작성일자", date: d }]);
    }),
  ]);
  const stores: StoreOption[] = (storeRes.data ?? []).map((s) => ({
    code: s.code as string,
    name: s.name as string,
    last: lastByStore.get(s.code as string) ?? [],
  }));
  const storeName = new Map(stores.map((s) => [s.code, s.name]));

  const digits = (s: string) => s.replace(/\D/g, "");
  const accounts: AccountOption[] = (acctRes.data ?? []).map((a) => ({
    id: a.id as number,
    label: `${a.alias} · ${a.bank_name} ···${digits(a.account_no as string).slice(-4)}`,
    lastDate: lastByAcct.get(a.id as number) ?? null,
  }));
  const acctName = new Map(accounts.map((a) => [a.id, a.label]));
  const batches: BatchRow[] = (batchRes.data ?? []).map((b) => ({
    id: b.id as number,
    kind: KIND_LABEL[b.kind as string] ?? (b.kind as string),
    target:
      b.kind === "bank"
        ? acctName.get(b.account_id as number) ?? String(b.account_id)
        : storeName.get(b.store_code as string) ?? (b.store_code as string),
    fileName: b.file_name as string,
    period: b.period_from ? `${b.period_from} ~ ${b.period_to}` : "—",
    total: b.rows_total as number,
    inserted: b.rows_inserted as number,
    updated: (b.rows_updated as number | undefined) ?? 0,
    duplicate: b.rows_duplicate as number,
    status: b.status as "active" | "reverted",
    by: (b.uploaded_by_email as string | null) ?? "—",
    at: fmtTime(b.uploaded_at as string),
    revertedBy: (b.reverted_by_email as string | null) ?? null,
    revertedAt: b.reverted_at ? fmtTime(b.reverted_at as string) : null,
    hasOriginal: !!b.storage_path,
  }));

  return (
    <>
      <TopBar active="/upload" name={profile!.display_name} role={profile!.role} asOf={null} />

      <section className="mt-5 flex items-start gap-3">
        <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-500 to-indigo-600 text-white shadow-sm">
          <IconUpload className="size-4" />
        </span>
        <div>
          <h1 className="text-xl font-bold tracking-tight text-ink">데이터 업로드</h1>
          <p className="mt-1 text-sm leading-relaxed text-ink-2">
            파일을 올리면 검사 → 미리보기 → 확정 순서로 반영됩니다. 이미 들어 있는 내용은 자동으로 건너뛰므로 기간이 겹쳐도 되고,
            잘못 올린 파일은 업로드 이력에서 되돌릴 수 있습니다.
          </p>
        </div>
      </section>

      <nav aria-label="업로드 종류" className="mt-5 inline-flex flex-wrap gap-1.5 rounded-2xl border border-hairline bg-surface p-1.5 text-sm shadow-xs">
        {(
          [
            ["bank", "은행 거래내역"],
            ["pos", "POS 매출"],
            ["card", "카드 승인·정산"],
            ["tax", "세금계산서"],
          ] as const
        ).map(([k, label]) => (
          <Link
            key={k}
            href={k === "bank" ? "/upload" : `/upload?tab=${k}`}
            aria-current={tab === k ? "page" : undefined}
            className={`rounded-xl px-4 py-1.5 text-xs font-semibold transition-all ${
              tab === k
                ? "bg-gradient-to-r from-indigo-600 via-violet-600 to-sky-500 text-white shadow-sm"
                : "text-ink-2 hover:bg-surface-2 hover:text-ink"
            }`}
          >
            {label}
          </Link>
        ))}
      </nav>

      {tab === "bank" ? (
        <section className="demo-card relative mt-4 overflow-hidden rounded-2xl border border-hairline/90 p-5 sm:p-6">
          <div aria-hidden className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-indigo-500 via-violet-500 to-cyan-400" />
          <h2 className="text-base font-bold text-ink">은행 거래내역 올리기</h2>
          <p className="mt-1 text-xs text-ink-2">반영 후 거래 분류(ETL)가 자동으로 실행됩니다.</p>
          <BankUpload accounts={accounts} />
        </section>
      ) : tab === "pos" ? (
        <section className="demo-card relative mt-4 overflow-hidden rounded-2xl border border-hairline/90 p-5 sm:p-6">
          <div aria-hidden className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-emerald-500 via-teal-400 to-cyan-400" />
          <h2 className="text-base font-bold text-ink">POS 일별 매출 올리기</h2>
          <p className="mt-1 text-xs leading-relaxed text-ink-2">
            지점별로 <b className="font-semibold text-ink">결제수단별 일매출</b>과 <b className="font-semibold text-ink">대분류별 일매출</b> 두 파일을
            올립니다. 파일 종류는 열 이름으로 자동 판별합니다. 같은 날짜가 다시 오면 값이 다를 때만 &lsquo;변경&rsquo;으로 덮어쓰고, 이전 값은
            되돌리기를 위해 보관합니다.
          </p>
          <StoreFileUpload stores={stores} mode="pos" />
        </section>
      ) : tab === "card" ? (
        <section className="demo-card relative mt-4 overflow-hidden rounded-2xl border border-hairline/90 p-5 sm:p-6">
          <div aria-hidden className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-violet-500 via-purple-500 to-pink-400" />
          <h2 className="text-base font-bold text-ink">카드 승인·정산 내역 올리기</h2>
          <p className="mt-1 text-xs leading-relaxed text-ink-2">
            여신금융협회 카드매출조회(또는 VAN사)에서 지점(가맹점)별로 <b className="font-semibold text-ink">승인내역</b>과{" "}
            <b className="font-semibold text-ink">입금(정산)내역</b>을 내려받아 올립니다. 파일 종류는 열 이름으로 자동 판별하고, 건별 파일은
            승인일·카드사별로 합칩니다. 승인내역은 POS 카드매출과, 정산내역은 승인내역·계약 수수료율과 대조합니다.
          </p>
          <StoreFileUpload stores={stores} mode="card" />
        </section>
      ) : (
        <section className="demo-card relative mt-4 overflow-hidden rounded-2xl border border-hairline/90 p-5 sm:p-6">
          <div aria-hidden className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-amber-500 via-orange-500 to-rose-400" />
          <h2 className="text-base font-bold text-ink">세금계산서·계산서 올리기</h2>
          <p className="mt-1 text-xs leading-relaxed text-ink-2">
            홈택스 <b className="font-semibold text-ink">전자(세금)계산서 → 목록조회</b>에서 지점(종사업장)별로 매입 세금계산서와 매입 계산서(면세)를
            각각 엑셀로 내려받아 올립니다. 매입·매출은 지점 사업자번호로, 거래처는 매입처 목록의 사업자번호로 자동 연결합니다. 국세청 승인번호가
            이미 있으면 건너뜁니다.
          </p>
          <StoreFileUpload stores={stores} mode="tax" />
        </section>
      )}

      <section className="demo-card mt-5 rounded-2xl border border-hairline/90 p-5 sm:p-6">
        <h2 className="text-base font-bold text-ink">업로드 이력 (최근 50건)</h2>
        <UploadHistory batches={batches} />
      </section>
    </>
  );
}
