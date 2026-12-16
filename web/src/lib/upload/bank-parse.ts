import "server-only";
import { ACCOUNT_RE, norm, readGrid, toDateParts, toNumber, toTime, validDate } from "./common";

/**
 * 은행 거래내역 파일(.xlsx/.xls/.csv) → 표준 거래 행.
 * 은행마다 양식이 달라서, 상단 30행 안에서 '열 이름'으로 머리글 행을 찾고 열을 맞춘다.
 * 날짜는 엑셀 일련번호를 직접 풀어 서버 시간대와 무관하게 처리한다.
 */

export type BankRow = {
  line: number; // 파일상의 행 번호 (1부터, 엑셀과 동일)
  tx_datetime: string; // 'YYYY-MM-DD HH:MM:SS'
  description: string;
  counterparty: string;
  deposit: number;
  withdrawal: number;
  balance: number;
  memo: string | null;
};

export type ParseIssue = { line: number | null; message: string };

export type ParsedBankFile = {
  rows: BankRow[];
  errors: ParseIssue[];
  warnings: ParseIssue[];
  headerLine: number | null;
  columns: Record<string, string>; // 표준 항목 → 파일의 열 이름
  accountNoInFile: string | null;
  sheetName: string | null;
  order: "asc" | "desc" | null;
};

type Field = "datetime" | "date" | "time" | "description" | "counterparty" | "deposit" | "withdrawal" | "balance" | "memo";

/** 열 이름 별칭 (공백·괄호·'(원)' 제거 후 비교) */
const ALIASES: Record<Field, string[]> = {
  datetime: ["거래일시", "거래일자시간", "거래일시분", "일시", "거래시각"],
  date: ["거래일자", "거래일", "일자", "날짜", "거래날짜"],
  time: ["거래시간", "시간", "시각"],
  description: ["적요", "거래구분", "구분", "거래종류", "입출금구분", "취급구분"],
  counterparty: ["기재내용", "내용", "거래내용", "받는분", "보낸분", "거래처", "의뢰인", "수취인", "입금자명", "상대계좌예금주명", "거래기록사항", "통장표시내용"],
  withdrawal: ["출금액", "출금", "찾으신금액", "지급금액", "출금금액", "인출금액", "찾으신금액원"],
  deposit: ["입금액", "입금", "맡기신금액", "입금금액", "예입금액", "맡기신금액원"],
  balance: ["잔액", "거래후잔액", "거래후잔고", "잔고", "통장잔액"],
  memo: ["메모", "비고", "통장메모", "참고"],
};

const FIELD_LABEL: Record<Field, string> = {
  datetime: "거래일시",
  date: "거래일자",
  time: "거래시간",
  description: "적요",
  counterparty: "내용(거래처)",
  deposit: "입금액",
  withdrawal: "출금액",
  balance: "잔액",
  memo: "메모",
};

export function parseBankFile(data: Uint8Array, fileName: string): ParsedBankFile {
  const out: ParsedBankFile = {
    rows: [],
    errors: [],
    warnings: [],
    headerLine: null,
    columns: {},
    accountNoInFile: null,
    sheetName: null,
    order: null,
  };

  const g = readGrid(data, fileName);
  if ("error" in g) {
    out.errors.push({ line: null, message: g.error });
    return out;
  }
  out.sheetName = g.sheetName;
  const grid = g.grid;

  /* 머리글 행 찾기 */
  let headerIdx = -1;
  let col: Partial<Record<Field, number>> = {};
  for (let i = 0; i < Math.min(grid.length, 30); i++) {
    const cells = (grid[i] ?? []).map(norm);
    const found: Partial<Record<Field, number>> = {};
    (Object.keys(ALIASES) as Field[]).forEach((f) => {
      const idx = cells.findIndex((c) => c && ALIASES[f].some((a) => c === norm(a)));
      if (idx >= 0) found[f] = idx;
    });
    const hasDate = found.datetime != null || found.date != null;
    if (hasDate && found.balance != null && (found.deposit != null || found.withdrawal != null)) {
      headerIdx = i;
      col = found;
      break;
    }
  }
  // 계좌번호: 머리글 위쪽(또는 상단 10행)에서 찾기
  for (let i = 0; i < Math.min(headerIdx >= 0 ? headerIdx : 10, grid.length); i++) {
    for (const c of grid[i] ?? []) {
      const m = String(c ?? "").match(ACCOUNT_RE);
      if (m) {
        out.accountNoInFile = m[1];
        break;
      }
    }
    if (out.accountNoInFile) break;
  }

  if (headerIdx < 0) {
    out.errors.push({
      line: null,
      message: "머리글 행을 찾지 못했습니다. 파일 상단에 '거래일시(또는 거래일자)', '입금액/출금액', '잔액' 열 이름이 있어야 합니다.",
    });
    return out;
  }
  out.headerLine = headerIdx + 1;
  const header = grid[headerIdx] ?? [];
  (Object.keys(col) as Field[]).forEach((f) => {
    out.columns[FIELD_LABEL[f]] = String(header[col[f]!] ?? "");
  });
  if (col.counterparty == null && col.description == null)
    out.warnings.push({ line: null, message: "'내용(거래처)'·'적요' 열을 찾지 못했습니다. 자동 분류가 거의 되지 않습니다." });

  /* 데이터 행 */
  const at = (r: unknown[], f: Field) => (col[f] != null ? r[col[f]!] : null);
  const parsed: BankRow[] = [];
  for (let i = headerIdx + 1; i < grid.length; i++) {
    const r = grid[i] ?? [];
    const line = i + 1;
    if (r.every((c) => c == null || String(c).trim() === "")) continue;
    const first = String(r.find((c) => c != null && String(c).trim() !== "") ?? "");
    if (/^(합계|총계|소계|total|※|\*)/i.test(first.trim())) continue;

    const dp = toDateParts(at(r, col.datetime != null ? "datetime" : "date"));
    if (!dp || !validDate(dp.date)) {
      out.errors.push({ line, message: `날짜를 읽을 수 없습니다: "${at(r, col.datetime != null ? "datetime" : "date") ?? ""}"` });
      continue;
    }
    const time = dp.time ?? toTime(at(r, "time")) ?? "00:00:00";
    const deposit = toNumber(at(r, "deposit"));
    const withdrawal = toNumber(at(r, "withdrawal"));
    const balance = toNumber(at(r, "balance"));
    if (deposit == null || withdrawal == null || balance == null) {
      out.errors.push({ line, message: "금액(입금·출금·잔액)이 숫자가 아닙니다." });
      continue;
    }
    if (deposit < 0 || withdrawal < 0) {
      out.errors.push({ line, message: "입금·출금액이 음수입니다." });
      continue;
    }
    if ((deposit > 0) === (withdrawal > 0)) {
      out.errors.push({
        line,
        message: deposit > 0 ? "입금과 출금이 한 행에 함께 있습니다." : "입금·출금이 모두 0입니다.",
      });
      continue;
    }
    if (at(r, "balance") == null || String(at(r, "balance")).trim() === "") {
      out.errors.push({ line, message: "잔액이 비어 있습니다." });
      continue;
    }
    const memo = at(r, "memo");
    parsed.push({
      line,
      tx_datetime: `${dp.date} ${time}`,
      description: String(at(r, "description") ?? "").trim(),
      counterparty: String(at(r, "counterparty") ?? "").trim(),
      deposit,
      withdrawal,
      balance,
      memo: memo == null || String(memo).trim() === "" ? null : String(memo).trim(),
    });
  }

  if (parsed.length === 0) {
    if (out.errors.length === 0) out.errors.push({ line: null, message: "거래 행이 없습니다." });
    return out;
  }

  /* 정렬: 은행 파일은 최신순이 많음 → 오래된 순으로. 같은 시각은 파일 순서 유지 */
  const desc = parsed.length > 1 && parsed[0].tx_datetime > parsed[parsed.length - 1].tx_datetime;
  out.order = desc ? "desc" : "asc";
  const ordered = (desc ? [...parsed].reverse() : parsed)
    .map((r, k) => ({ r, k }))
    .sort((a, b) => (a.r.tx_datetime < b.r.tx_datetime ? -1 : a.r.tx_datetime > b.r.tx_datetime ? 1 : a.k - b.k))
    .map((x) => x.r);

  /* 잔액 연속성: 직전 잔액 + 입금 − 출금 = 잔액 */
  for (let i = 1; i < ordered.length; i++) {
    const p = ordered[i - 1];
    const c = ordered[i];
    const expect = p.balance + c.deposit - c.withdrawal;
    if (expect !== c.balance) {
      out.errors.push({
        line: c.line,
        message: `잔액이 이어지지 않습니다: 직전 잔액 ${p.balance.toLocaleString()} + 입금 ${c.deposit.toLocaleString()} − 출금 ${c.withdrawal.toLocaleString()} = ${expect.toLocaleString()} 이어야 하는데 ${c.balance.toLocaleString()}`,
      });
      if (out.errors.length > 50) break;
    }
  }
  out.rows = ordered;
  return out;
}
