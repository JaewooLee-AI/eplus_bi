import "server-only";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export const ROLE_LABEL: Record<string, string> = {
  owner: "경영관리",
  finance: "경리",
  consultant: "분석가",
  store_manager: "지점장",
  marketing: "마케팅",
  md: "MD",
};
/** 경영 대시보드·경리 화면을 볼 수 있는 역할 (RLS 의 finance_read 와 동일) */
export const EXEC_ROLES = ["owner", "finance", "consultant"];

/** 사용자 관리 화면에서 등록할 수 있는 역할 */
export const ASSIGNABLE_ROLES = ["owner", "finance", "store_manager"] as const;

export type Profile = { display_name: string; role: string; store_code: string | null; active: boolean };

/**
 * 로그인 사용자 + 프로필. 비로그인 시 /login 으로 이동.
 * getClaims(): 로그인 토큰(JWT)을 서명키로 서버에서 바로 검증 — 인증 서버 왕복 없음.
 * (사용 중지 사용자는 아래 profiles.active 와 RLS 의 user_role() 이 매 요청 막는다)
 */
export async function getViewer() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (!claims?.sub) redirect("/login");
  const user = { id: claims.sub, email: typeof claims.email === "string" ? claims.email : undefined };
  // select * : 마이그레이션 006(active 컬럼) 적용 전에도 동작하도록
  const { data: row } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
  const profile: Profile | null = row
    ? { display_name: row.display_name, role: row.role, store_code: row.store_code ?? null, active: row.active !== false }
    : null;
  if (profile && !profile.active) {
    // 비활성화된 사용자: 세션을 끊고 로그인 화면으로
    await supabase.auth.signOut();
    redirect("/login?inactive=1");
  }
  return { supabase, user, profile, canViewFinance: !!profile && EXEC_ROLES.includes(profile.role) };
}
