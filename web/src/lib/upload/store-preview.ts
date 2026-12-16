import type { ParseIssue } from "./bank-parse";

/** 지점 단위 업로드(POS·카드) 미리보기 — 화면(StoreFileUpload)과 서버 액션이 함께 쓰는 모양 */
export type StorePreview = {
  ok: boolean;
  kind: string | null;
  kindLabel: string;
  fileName: string;
  storeCode: string;
  storeName: string;
  sheetName: string | null;
  headerLine: number | null;
  columns: Record<string, string>;
  total: number;
  newCount: number;
  updCount: number;
  dupCount: number;
  from: string | null;
  to: string | null;
  unitLabel: string; // 예: "파일 행 (일)", "승인일×카드사"
  sumLabel: string; // 예: "총매출 합계"
  salesSum: number;
  changeBasis: string; // 바뀌는 값 표의 기준 (예: "총매출")
  changes: { key: string; before: number; after: number }[];
  errors: ParseIssue[];
  warnings: ParseIssue[];
  sampleHead: string[];
  sampleAlign: ("l" | "r")[];
  sample: string[][];
};

export type CommitResult = { ok: boolean; message: string };
