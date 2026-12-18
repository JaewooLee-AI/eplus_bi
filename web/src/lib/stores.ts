/** 지점 정의 — 색은 항상 지점을 따라간다 (카테고리 슬롯 1~3, 전 쌍 색각이상 검증 통과) */
export const STORES = [
  { code: "PN", name: "평내점", slot: 0 },
  { code: "HP", name: "광주점", slot: 1 },
  { code: "TG", name: "퇴계원점", slot: 2 },
] as const;

export type StoreCode = (typeof STORES)[number]["code"];
export const STORE_NAME: Record<string, string> = Object.fromEntries(STORES.map((s) => [s.code, s.name]));
STORE_NAME.HQ = "본사";
