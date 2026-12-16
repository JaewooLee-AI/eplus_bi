"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export type LoginState = {
  step: "email" | "code";
  email: string;
  error: string | null;
  info: string | null;
  /** 마지막 발송 시각 (재발송 타이머 기준) */
  sentAt: number;
};

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/**
 * 1단계: 인증번호 발송.
 * 명부(app_users)에 없는 이메일은 Auth Hook + DB 트리거가 계정 생성을 막고,
 * 화면에 "등록되지 않은 이메일"로 안내한다 (내부 사용자 10명 규모 — 사용 편의 우선).
 */
export async function sendCode(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  if (!EMAIL_RE.test(email)) {
    return { step: "email", email, error: "이메일 형식을 확인하세요.", info: null, sentAt: _prev.sentAt };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { shouldCreateUser: true }, // 첫 로그인 시 계정 생성 — 명부 확인은 Hook + DB 트리거(008)
  });

  if (error) {
    if (error.status === 429 || error.code === "over_email_send_rate_limit") {
      return {
        step: _prev.step,
        email,
        error: "인증번호 요청이 너무 잦습니다. 1분 뒤 다시 시도하세요.",
        info: null,
        sentAt: _prev.sentAt,
      };
    }
    // 명부에 없거나 사용 중지된 이메일
    //  - DB 트리거(008) 거부 → Auth 가 500 "Database error saving new user"
    //  - Auth Hook 거부 → 403 "등록되지 않은 사용자입니다."
    const unregistered =
      /database error saving new user/i.test(error.message) ||
      error.status === 403 ||
      error.message.includes("등록되지 않은");
    if (unregistered) {
      return {
        step: "email",
        email,
        error: "등록되지 않은 이메일입니다. 주소를 다시 확인하거나, 경영관리 담당자에게 사용자 등록을 요청하세요.",
        info: null,
        sentAt: _prev.sentAt,
      };
    }
    console.error("[login] signInWithOtp", error.status, error.code, error.message);
    return {
      step: "email",
      email,
      error: "인증 메일을 보내지 못했습니다. 잠시 뒤 다시 시도하거나 관리자에게 문의하세요.",
      info: null,
      sentAt: _prev.sentAt,
    };
  }

  return {
    step: "code",
    email,
    error: null,
    info: "인증번호를 보냈습니다. 메일함(스팸함 포함)을 확인하세요. 처음 로그인할 때 받은 메일에 숫자가 없으면, 1분 뒤 [인증번호 다시 받기]를 누르세요.",
    sentAt: Date.now(),
  };
}

/** 2단계: 인증번호 확인 → 세션 생성 */
export async function verifyCode(prev: LoginState, formData: FormData): Promise<LoginState> {
  const email = String(formData.get("email") ?? prev.email).trim().toLowerCase();
  const token = String(formData.get("token") ?? "").replace(/\s/g, "");
  if (!/^\d{6,10}$/.test(token)) {
    return { ...prev, step: "code", email, error: "메일로 받은 숫자 인증번호를 입력하세요.", info: null };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({ email, token, type: "email" });
  if (error) {
    return {
      ...prev,
      step: "code",
      email,
      error: "인증번호가 올바르지 않거나 만료되었습니다. 새 인증번호를 요청하세요.",
      info: null,
    };
  }
  redirect("/");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
