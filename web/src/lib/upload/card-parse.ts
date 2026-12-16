import "server-only";
import { findHeader, isBlankRow, isTotalRow, norm, readGrid, toDateParts, toNumber, validDate } from "./common";
import type { ParseIssue } from "./bank-parse";

/**
 * 카드 파일 → 표준 행 (지점 × 승인일 × 카드사). 머리글로 종류를 자동 판별한다.
 *  - 정산(입금)내역: 매출일자(승인일) · 카드사 · 입금일자 · 매출금액 · 수수료 · 입금액
 *  - 승인내역: 승인일자 · 카드사 · 승인금액 (+ 승인건수 · 취소금액 이면 일자별 집계 파일,
 *              없으면 건별 파일로 보고 같은 날·카드사끼리 합침. '구분=취소' 또는 음수 금액은 취소)
 * 여신금융협회 카드매출조회·VAN 사 내려받기 양식의 흔한 열 이름을 받는다.
 */

export type CardKind = "card_approval" | "card_settlement";

export type ApprovalRow = {
  line: number; // 첫 줄 (건별 파일은 여러 줄이 합쳐짐)
  lines: number; // 합쳐진 줄 수
  approval_date: string;
  card_company: string;
  approval_count: number;
  approval_amount: number;
  cancel_amount: number;
};
export type SettlementRow = {
  line: number;
  lines: number;
  approval_date: string;
  card_company: string;
  deposit_date: string;
  sales_amount: number;
  fee_amount: number;
  deposit_amount: number;
};

export type ParsedCardFile = {
  kind: CardKind | null;
  detail: boolean; // 건별 파일 여부 (승인내역)
  approval: ApprovalRow[];
  settlement: SettlementRow[];
  errors: ParseIssue[];
  warnings: ParseIssue[];
  headerLine: number | null;
  columns: Record<string, string>;
  sheetName: string | null;
  storeColumn: string[];
  titleText: string[];
  futureDeposits: number; // 입금 예정(오늘 이후) 건수
};

type AF = "date" | "store" | "company" | "count" | "amount" | "cancel" | "type";
type SF = "depositDate" | "date" | "store" | "company" | "sales" | "fee" | "deposit";

const STORE = ["가맹점명", "가맹점", "점포", "매장", "지점", "점포명", "매장명", "지점명"];
const COMPANY = ["카드사", "카드사명", "매입사", "매입사명", "발급사", "발급사명", "카드종류", "카드구분"];

const APPR: Record<AF, string[]> = {
  date: ["승인일자", "승인일", "거래일자", "매출일자", "승인일시", "거래일시", "일자"],
  store: STORE,
  company: COMPANY,
  count: ["승인건수", "건수", "거래건수"],
  amount: ["승인금액", "승인액", "거래금액", "금액", "매출금액"],
  cancel: ["취소금액", "취소액", "승인취소금액"],
  type: ["구분", "거래구분", "승인구분", "승인취소구분", "상태"],
};
const SETL: Record<SF, string[]> = {
  depositDate: ["입금일자", "입금일", "입금예정일", "입금예정일자", "지급일자", "지급일", "지급예정일"],
  date: ["매출일자", "승인일자", "거래일자", "매출일", "승인일"],
  store: STORE,
  company: COMPANY,
  sales: ["매출금액", "매출액", "청구금액", "승인금액", "거래금액", "결제금액"],
  fee: ["수수료", "가맹점수수료", "수수료금액", "수수료합계"],
  deposit: ["입금액", "입금금액", "지급금액", "실입금액", "입금예정금액", "정산금액"],
};
const LABEL: Record<string, string> = {
  date: "승인일",
  depositDate: "입금일",
  store: "지점",
  company: "카드사",
  count: "승인건수",
  amount: "승인금액",
  cancel: "취소금액",
  type: "구분",
  sales: "매출금액",
  fee: "수수료",
  deposit: "입금액",
};

const COMPANY_ALIASES: Record<string, string[]> = {
  SH: ["sh", "신한", "신한카드"],
  KB: ["kb", "국민", "kb국민", "kb국민카드", "국민카드"],
  SS: ["ss", "삼성", "삼성카드"],
  HD: ["hd", "현대", "현대카드"],
  LT: ["lt", "롯데", "롯데카드"],
  HN: ["hn", "하나", "하나카드", "외환", "하나sk", "하나외환"],
  WR: ["wr", "우리", "우리카드"],
  BC: ["bc", "비씨", "비씨카드", "bc카드"],
};
export const COMPANY_NAME: Record<string, string> = {
  SH: "신한",
  KB: "KB국민",
  SS: "삼성",
  HD: "현대",
  LT: "롯데",
  HN: "하나",
  WR: "우리",
  BC: "BC",
};

export function companyCode(v: unknown): string | null {
  const s = norm(v);
  if (!s) return null;
  for (const [code, names] of Object.entries(COMPANY_ALIASES)) if (names.some((n) => norm(n) === s)) return code;
  for (const [code, names] of Object.entries(COMPANY_ALIASES))
    if (names.some((n) => n.length >= 2 && !/^[a-z]+$/.test(n) && s.startsWith(norm(n)))) return code;
  return null;
}

export function parseCardFile(data: Uint8Array, fileName: string, today: string): ParsedCardFile {
  const out: ParsedCardFile = {
    kind: null,
    detail: false,
    approval: [],
    settlement: [],
    errors: [],
    warnings: [],
    headerLine: null,
    columns: {},
    sheetName: null,
    storeColumn: [],
    titleText: [],
    futureDeposits: 0,
  };
  const g = readGrid(data, fileName);
  if ("error" in g) {
    out.errors.push({ line: null, message: g.error });
    return out;
  }
  out.sheetName = g.sheetName;
  const grid = g.grid;

  // 입금일 + 수수료(또는 입금액) 열이 있으면 정산내역
  const setl = findHeader<SF>(
    grid,
    SETL,
    (f) => f.depositDate != null && f.date != null && f.company != null && f.sales != null && (f.fee != null || f.deposit != null),
  );
  const appr = setl ? null : findHeader<AF>(grid, APPR, (f) => f.date != null && f.company != null && f.amount != null);
  const hdr = setl ?? appr;
  if (!hdr) {
    out.errors.push({
      line: null,
      message:
        "머리글 행을 찾지 못했습니다. 승인내역은 '승인일자·카드사·승인금액' 열이, 정산(입금)내역은 '매출일자·카드사·입금일자·매출금액·수수료(또는 입금액)' 열이 있어야 합니다.",
    });
    return out;
  }
  out.kind = setl ? "card_settlement" : "card_approval";
  out.headerLine = hdr.index + 1;
  const header = grid[hdr.index] ?? [];
  for (const [f, idx] of Object.entries(hdr.col) as [string, number][]) out.columns[LABEL[f]] = String(header[idx] ?? "");
  for (let i = 0; i < hdr.index; i++) for (const c of grid[i] ?? []) if (c != null && String(c).trim()) out.titleText.push(String(c).trim());

  const at = (r: unknown[], idx: number | undefined) => (idx != null ? r[idx] : null);
  const storeVals = new Set<string>();
  const unknownCo = new Map<string, number>();
  const approvals = new Map<string, ApprovalRow>();
  const settlements = new Map<string, SettlementRow>();
  out.detail = !!appr && appr.col.count == null;

  for (let i = hdr.index + 1; i < grid.length; i++) {
    const r = grid[i] ?? [];
    const line = i + 1;
    if (isBlankRow(r) || isTotalRow(r)) continue;
    const dp = toDateParts(at(r, hdr.col.date));
    if (!dp || !validDate(dp.date)) {
      out.errors.push({ line, message: `날짜를 읽을 수 없습니다: "${at(r, hdr.col.date) ?? ""}"` });
      continue;
    }
    if (dp.date > today) {
      out.errors.push({ line, message: `미래 승인일입니다: ${dp.date}` });
      continue;
    }
    const sv = at(r, hdr.col.store);
    if (sv != null && String(sv).trim()) storeVals.add(String(sv).trim());
    const rawCo = at(r, hdr.col.company);
    const co = companyCode(rawCo);
    if (!co) {
      const k = String(rawCo ?? "").trim() || "(빈 칸)";
      if (!unknownCo.has(k)) unknownCo.set(k, line);
      continue;
    }
    const key = `${dp.date}|${co}`;

    if (setl) {
      const c = setl.col;
      const dd = toDateParts(at(r, c.depositDate));
      if (!dd || !validDate(dd.date)) {
        out.errors.push({ line, message: `입금일을 읽을 수 없습니다: "${at(r, c.depositDate) ?? ""}"` });
        continue;
      }
      if (dd.date < dp.date) {
        out.errors.push({ line, message: `입금일(${dd.date})이 매출일(${dp.date})보다 빠릅니다.` });
        continue;
      }
      const sales = toNumber(at(r, c.sales));
      let fee = c.fee != null ? toNumber(at(r, c.fee)) : null;
      let dep = c.deposit != null ? toNumber(at(r, c.deposit)) : null;
      if (sales == null || (c.fee != null && fee == null) || (c.deposit != null && dep == null)) {
        out.errors.push({ line, message: "금액이 숫자가 아닙니다." });
        continue;
      }
      if (fee != null) fee = Math.abs(fee); // 수수료를 음수로 적는 양식 대응
      if (dep == null) dep = sales - fee!;
      if (fee == null) fee = sales - dep;
      if (sales - fee !== dep) {
        out.errors.push({ line, message: `매출금액 ${sales.toLocaleString()} − 수수료 ${fee.toLocaleString()} ≠ 입금액 ${dep.toLocaleString()} (보류·기타 공제가 있으면 해당 열 이름을 알려 주세요)` });
        continue;
      }
      const o = settlements.get(key);
      if (o) {
        if (o.deposit_date !== dd.date) {
          out.errors.push({ line, message: `같은 매출일·카드사(${dp.date} ${COMPANY_NAME[co]})의 입금일이 다릅니다 (${o.deposit_date} / ${dd.date}). 나눠 입금된 경우는 지원하지 않습니다.` });
          continue;
        }
        o.sales_amount += sales;
        o.fee_amount += fee;
        o.deposit_amount += dep;
        o.lines++;
      } else {
        settlements.set(key, { line, lines: 1, approval_date: dp.date, card_company: co, deposit_date: dd.date, sales_amount: sales, fee_amount: fee, deposit_amount: dep });
      }
    } else {
      const c = appr!.col;
      const amt = toNumber(at(r, c.amount));
      const cnt = c.count != null ? toNumber(at(r, c.count)) : null;
      const cancel = c.cancel != null ? toNumber(at(r, c.cancel)) : 0;
      if (amt == null || cancel == null || (c.count != null && cnt == null)) {
        out.errors.push({ line, message: "금액·건수가 숫자가 아닙니다." });
        continue;
      }
      let a = 0;
      let x = Math.abs(cancel);
      let k = 0;
      if (out.detail) {
        const isCancel = /취소|cancel/i.test(String(at(r, c.type) ?? "")) || amt < 0;
        if (isCancel) x += Math.abs(amt);
        else {
          a = amt;
          k = 1;
        }
      } else {
        if (amt < 0) {
          out.errors.push({ line, message: `승인금액이 음수입니다 (${amt.toLocaleString()}). 취소는 '취소금액' 열에 적혀 있어야 합니다.` });
          continue;
        }
        a = amt;
        k = cnt!;
        if (approvals.has(key)) {
          out.errors.push({ line, message: `같은 승인일·카드사가 두 번 나옵니다: ${dp.date} ${COMPANY_NAME[co]}` });
          continue;
        }
      }
      const o = approvals.get(key);
      if (o) {
        o.approval_amount += a;
        o.cancel_amount += x;
        o.approval_count += k;
        o.lines++;
      } else {
        approvals.set(key, { line, lines: 1, approval_date: dp.date, card_company: co, approval_count: k, approval_amount: a, cancel_amount: x });
      }
    }
  }

  for (const [name, line] of unknownCo)
    out.errors.push({ line, message: `알 수 없는 카드사: "${name}" (신한·KB국민·삼성·현대·롯데·하나·우리·BC 중 하나여야 함. 새 카드사면 담당자에게 등록 요청)` });

  out.storeColumn = [...storeVals];
  const byKey = <T extends { approval_date: string; card_company: string }>(a: T, b: T) =>
    a.approval_date.localeCompare(b.approval_date) || a.card_company.localeCompare(b.card_company);
  out.approval = [...approvals.values()].sort(byKey);
  out.settlement = [...settlements.values()].sort(byKey);
  out.futureDeposits = out.settlement.filter((s) => s.deposit_date > today).length;

  for (const a of out.approval)
    if (a.cancel_amount > a.approval_amount)
      out.warnings.push({ line: a.line, message: `${a.approval_date} ${COMPANY_NAME[a.card_company]}: 취소금액이 승인금액보다 큽니다 — 전날 승인분 취소가 몰린 날인지 확인` });
  if (out.detail && out.approval.length)
    out.warnings.push({ line: null, message: `건별 내역으로 보고 같은 승인일·카드사끼리 합쳤습니다 (파일 ${out.approval.reduce((s, a) => s + a.lines, 0).toLocaleString()}줄 → ${out.approval.length.toLocaleString()}건).` });
  if (out.approval.length + out.settlement.length === 0 && out.errors.length === 0) out.errors.push({ line: null, message: "카드 내역 행이 없습니다." });
  return out;
}
