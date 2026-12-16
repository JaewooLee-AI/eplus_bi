import type { Metadata } from "next";
import { io } from "next/cache";
import { Suspense } from "react";
import { getViewer, ROLE_LABEL } from "@/lib/viewer";
import { STORE_NAME } from "@/lib/stores";
import { NoAccess, TopBar } from "@/components/ui/TopBar";
import { RegisterForm, UserTable, type AppUser } from "@/components/admin/UserAdmin";

export const metadata: Metadata = { title: "사용자 관리 · E플러스마트 BI" };

export default function AdminUsersPage() {
  return (
    <main className="mx-auto max-w-6xl px-4 pt-4 pb-16 sm:px-6">
      <Suspense fallback={<p className="mt-10 text-sm text-ink-2">불러오는 중…</p>}>
        <AdminUsers />
      </Suspense>
    </main>
  );
}

type LogRow = {
  id: number;
  at: string;
  actor_email: string | null;
  action: string;
  email: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
};

const ACTION_LABEL: Record<string, string> = {
  register: "등록",
  update: "변경",
  activate: "사용 재개",
  deactivate: "사용 중지",
  delete: "등록 삭제",
  first_login: "첫 로그인",
};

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

function describe(r: LogRow): string {
  const label = (x: Record<string, unknown> | null) =>
    x ? `${ROLE_LABEL[String(x.role)] ?? x.role}${x.store_code ? `(${STORE_NAME[String(x.store_code)] ?? x.store_code})` : ""}` : "";
  if (r.action === "register") return `${r.after?.display_name ?? ""} · ${label(r.after)}`;
  if (r.action === "update") {
    const parts: string[] = [];
    if (r.before?.display_name !== r.after?.display_name) parts.push(`이름 ${r.before?.display_name} → ${r.after?.display_name}`);
    if (label(r.before) !== label(r.after)) parts.push(`${label(r.before)} → ${label(r.after)}`);
    return parts.join(", ");
  }
  return "";
}

async function AdminUsers() {
  await io();
  const { supabase, user, profile } = await getViewer();

  if (profile?.role !== "owner") {
    return (
      <>
        <TopBar active="/admin/users" name={profile?.display_name ?? user.email ?? ""} role={profile?.role} asOf={null} showNav={false} />
        <NoAccess title="사용자 관리" role={profile?.role} />
      </>
    );
  }

  const [usersRes, signinRes, logRes] = await Promise.all([
    supabase.from("app_users").select("email, display_name, role, store_code, active, user_id, created_at"),
    supabase.rpc("app_user_signins"),
    supabase.from("user_admin_log").select("*").order("at", { ascending: false }).limit(30),
  ]);

  if (usersRes.error) {
    return (
      <>
        <TopBar active="/admin/users" name={profile.display_name} role={profile.role} asOf={null} />
        <section className="mt-6 rounded-2xl border border-hairline bg-surface p-6">
          <h1 className="text-lg font-semibold">사용자 명부를 불러오지 못했습니다</h1>
          <p className="mt-2 text-sm text-ink-2">
            {usersRes.error.message} — Supabase SQL Editor 에서 마이그레이션 006(user_admin)을 실행했는지 확인하세요.
          </p>
        </section>
      </>
    );
  }

  const signins = new Map(
    ((signinRes.data ?? []) as { email: string; last_sign_in_at: string | null }[]).map((r) => [r.email, r.last_sign_in_at]),
  );
  const ROLE_ORDER = ["owner", "finance", "store_manager"];
  const rank = (r: string) => (ROLE_ORDER.includes(r) ? ROLE_ORDER.indexOf(r) : 99);
  const users: AppUser[] = (usersRes.data ?? [])
    .map((u) => ({
      email: u.email as string,
      display_name: u.display_name as string,
      role: u.role as string,
      store_code: (u.store_code as string | null) ?? null,
      active: u.active as boolean,
      linked: !!u.user_id,
      lastSignIn: fmtTime(signins.get(u.email as string) ?? null),
      created: fmtTime(u.created_at as string),
    }))
    .sort(
      (a, b) =>
        Number(b.active) - Number(a.active) ||
        rank(a.role) - rank(b.role) ||
        (a.store_code ?? "").localeCompare(b.store_code ?? "") ||
        a.display_name.localeCompare(b.display_name, "ko"),
    );
  const logs = (logRes.data ?? []) as LogRow[];
  const active = users.filter((u) => u.active);
  const count = (r: string) => active.filter((u) => u.role === r).length;

  return (
    <>
      <TopBar active="/admin/users" name={profile.display_name} role={profile.role} asOf={null} />

      <section className="mt-5">
        <h1 className="text-xl font-semibold">사용자 관리</h1>
        <p className="mt-1 text-sm text-ink-2">
          여기에 등록된 이메일만 로그인할 수 있습니다. 로그인할 때마다 본인 메일로 받은 인증번호를 입력합니다 (비밀번호 없음).
          사용 활성 {active.length}명 — 경영관리 {count("owner")} · 경리 {count("finance")} · 지점장 {count("store_manager")}
        </p>
      </section>

      <section className="mt-5 rounded-2xl border border-hairline bg-surface p-5">
        <h2 className="text-base font-semibold">새 사용자 등록</h2>
        <RegisterForm />
      </section>

      <section className="mt-5 rounded-2xl border border-hairline bg-surface p-5">
        <h2 className="text-base font-semibold">등록된 사용자 ({users.length}명)</h2>
        <UserTable users={users} myEmail={(user.email ?? "").toLowerCase()} />
      </section>

      <section className="mt-5 rounded-2xl border border-hairline bg-surface p-5">
        <h2 className="text-base font-semibold">변경 이력 (최근 30건)</h2>
        {logs.length === 0 ? (
          <p className="mt-3 text-sm text-ink-2">아직 이력이 없습니다.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="text-left text-xs text-ink-2">
                <tr className="border-b border-hairline">
                  <th className="py-2 pr-3 font-medium">시각</th>
                  <th className="py-2 pr-3 font-medium">작업</th>
                  <th className="py-2 pr-3 font-medium">대상</th>
                  <th className="py-2 pr-3 font-medium">내용</th>
                  <th className="py-2 font-medium">처리자</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((r) => (
                  <tr key={r.id} className="border-b border-hairline last:border-0">
                    <td className="py-2 pr-3 whitespace-nowrap tabular-nums text-ink-2">{fmtTime(r.at)}</td>
                    <td className="py-2 pr-3 whitespace-nowrap">{ACTION_LABEL[r.action] ?? r.action}</td>
                    <td className="py-2 pr-3">{r.email}</td>
                    <td className="py-2 pr-3 text-ink-2">{describe(r)}</td>
                    <td className="py-2 text-ink-2">{r.actor_email ?? (r.action === "first_login" ? "본인" : "시스템")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
