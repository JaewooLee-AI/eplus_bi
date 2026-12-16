"use server";

import { refresh } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { ASSIGNABLE_ROLES } from "@/lib/viewer";
import { STORES } from "@/lib/stores";

export type AdminResult = { ok: boolean; message: string };

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

type Input = { email: string; display_name: string; role: string; store_code: string | null };

function validate(i: Input): string | null {
  if (!EMAIL_RE.test(i.email)) return "이메일 형식을 확인하세요.";
  if (!i.display_name.trim()) return "이름(표시명)을 입력하세요.";
  if (!(ASSIGNABLE_ROLES as readonly string[]).includes(i.role)) return "역할을 선택하세요.";
  if (i.role === "store_manager" && !STORES.some((s) => s.code === i.store_code))
    return "지점장은 담당 지점을 선택해야 합니다.";
  return null;
}

function dbMessage(e: { code?: string; message: string }): string {
  if (e.code === "23505") return "이미 등록된 이메일입니다.";
  if (e.code === "P0001") return e.message; // 트리거 안내 (예: 마지막 경영관리자 보호)
  if (e.code === "42501") return "사용자 관리 권한이 없습니다 (경영관리만 가능).";
  return `저장하지 못했습니다: ${e.message}`;
}

/** 현재 로그인한 경영관리자 (본인 계정 보호용) */
async function me() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return { supabase, myEmail: (user?.email ?? "").toLowerCase() };
}

export async function registerUser(_prev: AdminResult | null, fd: FormData): Promise<AdminResult> {
  const input: Input = {
    email: String(fd.get("email") ?? "").trim().toLowerCase(),
    display_name: String(fd.get("display_name") ?? "").trim(),
    role: String(fd.get("role") ?? ""),
    store_code: String(fd.get("store_code") ?? "") || null,
  };
  if (input.role !== "store_manager") input.store_code = null;
  const err = validate(input);
  if (err) return { ok: false, message: err };

  const { supabase } = await me();
  const { error } = await supabase.from("app_users").insert(input);
  if (error) return { ok: false, message: dbMessage(error) };
  refresh();
  return { ok: true, message: `${input.display_name} (${input.email}) 등록 완료 — 이제 이 이메일로 인증번호 로그인이 가능합니다.` };
}

export async function updateUser(input: Input): Promise<AdminResult> {
  const i = { ...input, display_name: input.display_name.trim() };
  if (i.role !== "store_manager") i.store_code = null;
  const err = validate(i);
  if (err) return { ok: false, message: err };

  const { supabase, myEmail } = await me();
  if (i.email === myEmail && i.role !== "owner")
    return { ok: false, message: "본인의 경영관리 권한은 직접 내릴 수 없습니다. 다른 경영관리자에게 요청하세요." };

  const { data, error } = await supabase
    .from("app_users")
    .update({ display_name: i.display_name, role: i.role, store_code: i.store_code })
    .eq("email", i.email)
    .select("email");
  if (error) return { ok: false, message: dbMessage(error) };
  if (!data?.length) return { ok: false, message: "사용자 관리 권한이 없습니다 (경영관리만 가능)." };
  refresh();
  return { ok: true, message: `${i.email} 변경 저장` };
}

export async function setActive(email: string, active: boolean): Promise<AdminResult> {
  const { supabase, myEmail } = await me();
  if (email === myEmail && !active) return { ok: false, message: "본인 계정은 사용 중지할 수 없습니다." };

  const { data, error } = await supabase.from("app_users").update({ active }).eq("email", email).select("email");
  if (error) return { ok: false, message: dbMessage(error) };
  if (!data?.length) return { ok: false, message: "사용자 관리 권한이 없습니다 (경영관리만 가능)." };
  refresh();
  return {
    ok: true,
    message: active ? `${email} 사용 재개` : `${email} 사용 중지 — 다음 화면 이동부터 모든 데이터가 차단됩니다.`,
  };
}

/** 한 번도 로그인하지 않은 등록(오타 등)만 삭제 — 로그인 이력이 있으면 사용 중지로 처리 */
export async function removeUser(email: string): Promise<AdminResult> {
  const { supabase, myEmail } = await me();
  if (email === myEmail) return { ok: false, message: "본인 계정은 삭제할 수 없습니다." };

  const { data, error } = await supabase
    .from("app_users")
    .delete()
    .eq("email", email)
    .is("user_id", null)
    .select("email");
  if (error) return { ok: false, message: dbMessage(error) };
  if (!data?.length)
    return { ok: false, message: "로그인 이력이 있는 사용자는 삭제할 수 없습니다. 사용 중지를 이용하세요." };
  refresh();
  return { ok: true, message: `${email} 등록 삭제` };
}
