"use server";

import { createClient } from "@/lib/supabase/server";

export type ReconStatus = "open" | "in_progress" | "resolved" | "accepted";
export type ReconTarget = {
  item_key: string;
  source: string;
  store_code: string | null;
  snapshot: { title: string; detail: string; event_date: string; diff: number };
};

const LABEL: Record<ReconStatus, string> = { open: "미처리", in_progress: "처리 중", resolved: "해결", accepted: "예외 인정" };

/** 대사 예외 건 처리 상태 바꾸기 (여러 건). 권한·필수 메모는 DB 함수가 다시 확인 */
export async function setReconStatus(items: ReconTarget[], status: ReconStatus, memo: string): Promise<{ ok: boolean; message: string }> {
  if (!items.length) return { ok: false, message: "처리할 항목을 선택하세요." };
  if (items.length > 500) return { ok: false, message: "한 번에 500건까지 처리할 수 있습니다." };
  if (status === "accepted" && !memo.trim()) return { ok: false, message: "예외 인정은 사유(메모)를 적어야 합니다." };
  if (memo.length > 500) return { ok: false, message: "메모는 500자까지 적을 수 있습니다." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("set_recon_status", { p_items: items, p_status: status, p_memo: memo });
  if (error) return { ok: false, message: `저장하지 못했습니다: ${error.message}` };
  // 화면 새로고침은 클라이언트가 저장 완료 뒤 따로 요청 (버튼이 새로고침 내내 잠기지 않도록)
  return { ok: true, message: `${(data as number).toLocaleString("ko-KR")}건을 '${LABEL[status]}'(으)로 바꿨습니다.` };
}
