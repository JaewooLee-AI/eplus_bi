import type { Metadata } from "next";
import { io } from "next/cache";
import { Suspense } from "react";
import { getViewer } from "@/lib/viewer";
import { NoAccess, TopBar } from "@/components/ui/TopBar";
import { IconLock } from "@/components/ui/Icons";
import { ApiSettings, type SettingRow } from "@/components/admin/ApiSettings";

export const metadata: Metadata = { title: "API 설정 · E플러스마트 BI" };

export default function SettingsPage() {
  return (
    <main className="mx-auto max-w-5xl px-4 pt-4 pb-16 sm:px-6">
      <Suspense fallback={<div className="mt-6 h-96 animate-pulse rounded-2xl bg-surface-2" />}>
        <SettingsView />
      </Suspense>
    </main>
  );
}

async function SettingsView() {
  await io();
  const { supabase, user, profile } = await getViewer();
  if (profile?.role !== "owner") {
    return (
      <>
        <TopBar active="/admin/settings" name={profile?.display_name ?? user.email ?? ""} role={profile?.role} asOf={null} showNav={false} />
        <NoAccess title="API 설정" role={profile?.role} />
      </>
    );
  }
  const { data, error } = await supabase
    .from("api_settings")
    .select("name, provider, label, is_secret, plain_value, masked, updated_at, updated_by, last_check_at, last_check_ok, last_check_msg")
    .order("sort_order");

  return (
    <>
      <TopBar active="/admin/settings" name={profile.display_name} role={profile.role} asOf={null} />
      <div className="mt-5 flex items-center gap-2.5">
        <span aria-hidden className="flex size-8 items-center justify-center rounded-xl bg-gradient-to-br from-slate-600 to-indigo-700 text-white shadow-sm">
          <IconLock className="size-4" />
        </span>
        <h1 className="text-xl font-bold tracking-tight text-ink">API 설정</h1>
      </div>
      <p className="mt-3 rounded-xl border border-hairline bg-surface-2/70 px-4 py-2.5 text-xs leading-relaxed text-ink-2">
        외부 Open API 키를 관리합니다. 키는 Supabase Vault에 <b>암호화</b>되어 저장되고, 저장 후에는 끝 4자리만 보입니다 (다시 볼 수 없음 — 바꿀 때는 새로 입력).
        매일 자동 수집(날씨·예보·시세)과 상권 수집 스크립트가 여기 저장된 키를 씁니다. 경영관리만 볼 수 있습니다.
      </p>
      {error ? (
        <section className="demo-card mt-4 rounded-2xl border border-hairline p-6">
          <h2 className="text-lg font-bold text-ink">API 설정을 불러오지 못했습니다</h2>
          <p className="mt-2 text-sm text-ink-2">
            {error.message} — Supabase SQL Editor에서 마이그레이션 020(api_settings)을 실행했는지 확인해 주세요.
          </p>
        </section>
      ) : (
        <ApiSettings rows={(data ?? []) as SettingRow[]} />
      )}
    </>
  );
}
