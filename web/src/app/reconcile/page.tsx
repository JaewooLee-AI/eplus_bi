import type { Metadata } from "next";
import { io } from "next/cache";
import { Suspense } from "react";
import { getViewer } from "@/lib/viewer";
import { withRetry } from "@/lib/dashboard-data";
import { NoAccess, TopBar } from "@/components/ui/TopBar";
import { IconReconcile } from "@/components/ui/Icons";
import { ReconBoard, type AutoResolved, type LogRow, type ReconItem } from "@/components/reconcile/ReconBoard";

export const metadata: Metadata = { title: "대사 업무 · E플러스마트 BI" };

export default function ReconcilePage() {
  return (
    <main className="mx-auto max-w-7xl px-4 pt-4 pb-16 sm:px-6">
      <Suspense fallback={<p className="mt-10 text-center text-sm text-ink-2">대사 결과를 계산하는 중…</p>}>
        <Reconcile />
      </Suspense>
    </main>
  );
}

const fmtTime = (s: string | null) =>
  s
    ? new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(s))
    : "";

async function Reconcile() {
  await io();
  const { supabase, user, profile, canViewFinance } = await getViewer();
  if (!canViewFinance || !profile) {
    return (
      <>
        <TopBar active="/reconcile" name={profile?.display_name ?? user.email ?? ""} role={profile?.role} asOf={null} showNav={false} />
        <NoAccess title="대사 업무 화면" role={profile?.role} />
      </>
    );
  }
  const canEdit = profile.role === "owner" || profile.role === "finance";

  const sidePromise = Promise.all([
    supabase.from("recon_items").select("*").order("updated_at", { ascending: false }).limit(2000),
    supabase.from("recon_item_log").select("*").order("at", { ascending: false }).limit(40),
    supabase.rpc("data_as_of"),
  ]);

  const items: ReconItem[] = [];
  let loadError: string | null = null;
  for (let off = 0; off < 20000; off += 1000) {
    const { data, error } = await withRetry(() =>
      supabase.from("v_recon_items").select("*").order("event_date", { ascending: false }).order("item_key").range(off, off + 999),
    );
    if (error) {
      loadError = error.message;
      break;
    }
    for (const r of data ?? [])
      items.push({
        item_key: r.item_key,
        source: r.source,
        store_code: r.store_code,
        event_date: r.event_date,
        title: r.title,
        detail: r.detail,
        expected: Number(r.expected ?? 0),
        actual: Number(r.actual ?? 0),
        diff: Number(r.diff ?? 0),
        status: r.status,
        memo: r.memo,
        by: r.updated_by_email,
        at: fmtTime(r.updated_at),
      });
    if (!data || data.length < 1000) break;
  }

  if (loadError) {
    return (
      <>
        <TopBar active="/reconcile" name={profile.display_name} role={profile.role} asOf={null} />
        <section className="demo-card mt-6 rounded-2xl border border-hairline p-6">
          <h1 className="text-lg font-bold text-ink">대사 결과를 불러오지 못했습니다</h1>
          <p className="mt-2 text-sm text-ink-2">
            {loadError.includes("does not exist") || loadError.includes("schema cache")
              ? "대사 업무용 뷰가 아직 없습니다. supabase/migrations/20261216000013_reconcile_workflow.sql 을 SQL Editor 에서 실행하세요."
              : loadError}
          </p>
        </section>
      </>
    );
  }

  const [recRes, logRes, asOfRes] = await sidePromise;
  const live = new Set(items.map((i) => i.item_key));
  const autoResolved: AutoResolved[] = (recRes.data ?? [])
    .filter((r) => !live.has(r.item_key))
    .map((r) => ({
      item_key: r.item_key,
      source: r.source,
      store_code: r.store_code,
      status: r.status,
      memo: r.memo,
      title: r.snapshot?.title ?? r.item_key,
      detail: r.snapshot?.detail ?? "",
      event_date: r.snapshot?.event_date ?? "",
      by: r.updated_by_email,
      at: fmtTime(r.updated_at),
    }));
  const titleOf = new Map(items.map((i) => [i.item_key, `${i.title} · ${i.detail}`]));
  for (const r of recRes.data ?? []) if (!titleOf.has(r.item_key) && r.snapshot) titleOf.set(r.item_key, `${r.snapshot.title} · ${r.snapshot.detail}`);
  const log: LogRow[] = (logRes.data ?? []).map((l) => ({
    id: l.id,
    what: titleOf.get(l.item_key) ?? l.item_key,
    status: l.status,
    memo: l.memo,
    by: l.by_email,
    at: fmtTime(l.at),
  }));

  return (
    <>
      <TopBar active="/reconcile" name={profile.display_name} role={profile.role} asOf={(asOfRes.data as string | null) ?? null} />
      <section className="mt-5 flex items-start gap-3">
        <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-sm">
          <IconReconcile className="size-4" />
        </span>
        <div>
          <h1 className="text-xl font-bold tracking-tight text-ink">대사 업무</h1>
          <p className="mt-1 text-sm leading-relaxed text-ink-2">
            업로드된 통장·POS·카드·세금계산서를 서로 맞춰 본 결과, 어긋난 건만 모았습니다. 확인한 건은 상태와 메모를 남기세요. 원인이 해소되면(예:
            늦은 정산 도착) 목록에서 자동으로 빠집니다.
          </p>
        </div>
      </section>
      <ReconBoard items={items} autoResolved={autoResolved} log={log} canEdit={canEdit} />
    </>
  );
}
