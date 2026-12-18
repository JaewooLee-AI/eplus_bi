"use server";

import { refresh } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { PROVIDERS, SETTING_NAMES, type ProviderId } from "@/lib/api-providers";
import { runTest, type TestResult } from "@/lib/api-tests";

export type SaveResult = { ok: boolean; message: string };

function dbMessage(e: { code?: string; message: string }): string {
  if (e.code === "42501") return "API 설정은 경영관리만 바꿀 수 있습니다.";
  if (e.code === "PGRST202" || /function .* does not exist/.test(e.message))
    return "DB 준비가 안 되어 있습니다 — 마이그레이션 020(api_settings)을 실행해 주세요.";
  return `저장하지 못했습니다: ${e.message}`;
}

/** 키 저장 (빈 값이면 삭제). 값은 Vault 에 암호화 저장되고 화면에는 끝 4자리만 남는다. */
export async function saveSetting(name: string, value: string): Promise<SaveResult> {
  if (!SETTING_NAMES.includes(name)) return { ok: false, message: "알 수 없는 설정입니다." };
  if (value.length > 500) return { ok: false, message: "값이 너무 깁니다." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_api_setting", { p_name: name, p_value: value.trim() });
  if (error) return { ok: false, message: dbMessage(error) };
  refresh();
  return { ok: true, message: value.trim() ? "저장했습니다." : "삭제했습니다." };
}

/** 연결 시험 — 서버에서 키를 꺼내 외부 API 를 호출하고 결과만 돌려준다 (키는 브라우저로 보내지 않음). */
export async function testProvider(id: ProviderId): Promise<TestResult> {
  const p = PROVIDERS.find((x) => x.id === id);
  if (!p) return { ok: false, msg: "알 수 없는 제공처입니다." };
  const supabase = await createClient();
  const values: Record<string, string | null> = {};
  for (const n of p.names) {
    const { data, error } = await supabase.rpc("get_api_setting", { p_name: n });
    if (error) return { ok: false, msg: dbMessage(error) };
    values[n] = (data as string | null) ?? null;
  }
  const r = await runTest(id, values);
  const summary = r.services ? `${r.msg} — ${r.services.map((s) => `${s.service}: ${s.ok ? "정상" : s.msg}`).join(" / ")}` : r.msg;
  for (const n of p.names) {
    if (n === "GEMINI_MODEL") continue;
    await supabase.rpc("record_api_check", { p_name: n, p_ok: r.ok, p_msg: summary });
  }
  refresh();
  return r;
}
