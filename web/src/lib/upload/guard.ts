import "server-only";
import { createClient } from "@/lib/supabase/server";

const UPLOAD_ROLES = ["owner", "finance"];

/** 업로드 권한 확인 (화면 단계). DB 함수에서도 역할을 다시 확인한다 */
export async function guard() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { supabase, error: "로그인이 필요합니다." };
  const { data: p } = await supabase.from("profiles").select("role, active").eq("id", user.id).maybeSingle();
  if (!p || p.active === false || !UPLOAD_ROLES.includes(p.role))
    return { supabase, error: "업로드 권한이 없습니다 (경영관리·경리만 가능)." };
  return { supabase, error: null as string | null };
}

