import "server-only";
import { findHeader, isBlankRow, isTotalRow, norm, readGrid, toDateParts, toNumber, validDate } from "./common";
import type { ParseIssue } from "./bank-parse";

/**
 * POS 일별 매출 파일 → 표준 행. 머리글로 종류를 자동 판별한다.
 *  - 결제수단별: 일자 · 객수 · 총매출 · 카드 · 현금 · (지역화폐) · (배달)
 *  - 대분류별:   일자 · 대분류 · 총매출 · 할인 · 순매출   (세로형: 하루 × 분류 = 1행)
 */

export type PosKind = "pos_payment" | "pos_category";

export type PaymentRow = {
  line: number;
  sales_date: string;
  customer_count: number;
  total_sales: number;
  card_sales: number;
  cash_sales: number;
  local_currency_sales: number;
  delivery_sales: number;
};
export type CategoryRow = {
  line: number;
  sales_date: string;
  category_code: string;
  gross_sales: number;
  discount_amount: number;
  net_sales: number;
};

export type ParsedPosFile = {
  kind: PosKind | null;
  payment: PaymentRow[];
  category: CategoryRow[];
  errors: ParseIssue[];
  warnings: ParseIssue[];
  headerLine: number | null;
  columns: Record<string, string>;
  sheetName: string | null;
  storeColumn: string[]; // '지점' 열의 서로 다른 값
  titleText: string[]; // 머리글 위 제목 줄 (예: "평내점 일별 매출현황")
};

type PF = "date" | "store" | "customers" | "total" | "card" | "cash" | "local" | "delivery";
type CF = "date" | "store" | "category" | "gross" | "discount" | "net";

const DATE = ["일자", "영업일자", "매출일자", "판매일자", "날짜", "거래일자", "기준일자"];
const STORE = ["점포", "매장", "지점", "점포명", "매장명", "지점명", "점포코드", "매장코드"];

const PAY: Record<PF, string[]> = {
  date: DATE,
  store: STORE,
  customers: ["객수", "고객수", "영수건수", "거래건수", "영수증수", "구매고객수", "결제건수"],
  total: ["총매출", "매출합계", "실매출", "실매출액", "총매출액", "합계", "매출액", "순매출", "결제합계", "총결제액"],
  card: ["카드", "카드매출", "신용카드", "카드결제", "카드금액"],
  cash: ["현금", "현금매출", "현금결제", "현금금액"],
  local: ["지역화폐", "지역상품권", "상품권", "지역화폐매출", "경기지역화폐", "지역화폐결제"],
  delivery: ["배달", "배달앱", "배달매출", "배달앱매출", "배달결제"],
};
const CAT: Record<CF, string[]> = {
  date: DATE,
  store: STORE,
  category: ["대분류", "분류", "대분류명", "카테고리", "상품분류", "부문", "분류명"],
  gross: ["총매출", "매출액", "판매액", "총판매액", "정상매출", "총매출액"],
  discount: ["할인", "할인액", "할인금액", "에누리", "할인합계"],
  net: ["순매출", "실매출", "순매출액", "실매출액", "매출합계"],
};
const LABEL: Record<string, string> = {
  date: "일자",
  store: "지점",
  customers: "객수",
  total: "총매출",
  card: "카드",
  cash: "현금",
  local: "지역화폐",
  delivery: "배달",
  category: "대분류",
  gross: "총매출",
  discount: "할인",
  net: "순매출",
};

/** POS 대분류명 → 코드 */
const CATEGORY_ALIASES: Record<string, string[]> = {
  produce: ["produce", "농산", "청과", "야채", "채소", "과일", "농산물", "과일채소"],
  meat: ["meat", "정육", "축산", "육류", "축산물"],
  seafood: ["seafood", "수산", "수산물", "생선", "건어물"],
  grocery: ["grocery", "공산", "가공", "가공식품", "공산품", "공산가공식품", "일배", "식품"],
  deli: ["deli", "반찬", "즉석", "델리", "반찬즉석", "조리식품", "반찬·즉석"],
  household: ["household", "생활", "생활용품", "잡화", "비식품", "생활잡화"],
};
export function categoryCode(v: unknown): string | null {
  const s = norm(v);
  if (!s) return null;
  for (const [code, names] of Object.entries(CATEGORY_ALIASES)) if (names.some((n) => norm(n) === s)) return code;
  for (const [code, names] of Object.entries(CATEGORY_ALIASES)) if (names.some((n) => n.length >= 2 && s.startsWith(norm(n)))) return code;
  return null;
}

export function parsePosFile(data: Uint8Array, fileName: string, today: string): ParsedPosFile {
  const out: ParsedPosFile = {
    kind: null,
    payment: [],
    category: [],
    errors: [],
    warnings: [],
    headerLine: null,
    columns: {},
    sheetName: null,
    storeColumn: [],
    titleText: [],
  };
  const g = readGrid(data, fileName);
  if ("error" in g) {
    out.errors.push({ line: null, message: g.error });
    return out;
  }
  out.sheetName = g.sheetName;
  const grid = g.grid;

  // 대분류 열이 있으면 대분류별 파일로 우선 판단
  const cat = findHeader<CF>(grid, CAT, (f) => f.date != null && f.category != null && (f.net != null || (f.gross != null && f.discount != null)));
  const pay = cat ? null : findHeader<PF>(grid, PAY, (f) => f.date != null && f.total != null && f.card != null && f.cash != null);
  const hdr = cat ?? pay;
  if (!hdr) {
    out.errors.push({
      line: null,
      message:
        "머리글 행을 찾지 못했습니다. 결제수단별 파일은 '일자·총매출·카드·현금' 열이, 대분류별 파일은 '일자·대분류·순매출(또는 총매출·할인)' 열이 있어야 합니다.",
    });
    return out;
  }
  out.kind = cat ? "pos_category" : "pos_payment";
  out.headerLine = hdr.index + 1;
  const header = grid[hdr.index] ?? [];
  for (const [f, idx] of Object.entries(hdr.col) as [string, number][]) out.columns[LABEL[f]] = String(header[idx] ?? "");

  // 제목 줄의 지점 표시 (예: "평내점 일별 매출현황")
  for (let i = 0; i < hdr.index; i++) for (const c of grid[i] ?? []) if (c != null && String(c).trim()) out.titleText.push(String(c).trim());

  const at = (r: unknown[], idx: number | undefined) => (idx != null ? r[idx] : null);
  const storeVals = new Set<string>();
  const seen = new Set<string>();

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
      out.errors.push({ line, message: `미래 날짜입니다: ${dp.date}` });
      continue;
    }
    const sv = at(r, hdr.col.store);
    if (sv != null && String(sv).trim()) storeVals.add(String(sv).trim());

    if (cat) {
      const c = cat.col;
      const code = categoryCode(at(r, c.category));
      if (!code) {
        out.errors.push({ line, message: `알 수 없는 대분류: "${at(r, c.category) ?? ""}" (농산·정육·수산·공산·반찬즉석·생활용품 중 하나여야 함)` });
        continue;
      }
      let gross = c.gross != null ? toNumber(at(r, c.gross)) : null;
      let disc = c.discount != null ? toNumber(at(r, c.discount)) : 0;
      let net = c.net != null ? toNumber(at(r, c.net)) : null;
      if ((c.gross != null && gross == null) || disc == null || (c.net != null && net == null)) {
        out.errors.push({ line, message: "금액이 숫자가 아닙니다." });
        continue;
      }
      disc = Math.abs(disc); // 할인을 음수로 적는 POS 대응
      if (net == null) net = gross! - disc;
      if (gross == null) gross = net + disc;
      if (gross - disc !== net) {
        out.errors.push({ line, message: `총매출 ${gross.toLocaleString()} − 할인 ${disc.toLocaleString()} ≠ 순매출 ${net.toLocaleString()}` });
        continue;
      }
      if (net < 0) out.warnings.push({ line, message: `순매출이 음수입니다 (${net.toLocaleString()}) — 반품이 많은 날인지 확인` });
      const key = `${dp.date}|${code}`;
      if (seen.has(key)) {
        out.errors.push({ line, message: `같은 날짜·대분류가 두 번 나옵니다: ${dp.date} ${code}` });
        continue;
      }
      seen.add(key);
      out.category.push({ line, sales_date: dp.date, category_code: code, gross_sales: gross, discount_amount: disc, net_sales: net });
    } else {
      const c = pay!.col;
      const v = {
        customers: c.customers != null ? toNumber(at(r, c.customers)) : 0,
        total: toNumber(at(r, c.total)),
        card: toNumber(at(r, c.card)),
        cash: toNumber(at(r, c.cash)),
        local: c.local != null ? toNumber(at(r, c.local)) : 0,
        delivery: c.delivery != null ? toNumber(at(r, c.delivery)) : 0,
      };
      if (Object.values(v).some((x) => x == null)) {
        out.errors.push({ line, message: "금액·객수가 숫자가 아닙니다." });
        continue;
      }
      const sum = v.card! + v.cash! + v.local! + v.delivery!;
      if (sum !== v.total) {
        out.errors.push({
          line,
          message: `결제수단 합계(${sum.toLocaleString()})가 총매출(${v.total!.toLocaleString()})과 다릅니다 (차이 ${(v.total! - sum).toLocaleString()})`,
        });
        continue;
      }
      if (seen.has(dp.date)) {
        out.errors.push({ line, message: `같은 날짜가 두 번 나옵니다: ${dp.date}` });
        continue;
      }
      seen.add(dp.date);
      if (v.total === 0) out.warnings.push({ line, message: `${dp.date} 매출 0 — 휴무일인지 확인` });
      out.payment.push({
        line,
        sales_date: dp.date,
        customer_count: v.customers!,
        total_sales: v.total!,
        card_sales: v.card!,
        cash_sales: v.cash!,
        local_currency_sales: v.local!,
        delivery_sales: v.delivery!,
      });
    }
  }

  if (!cat && pay && pay.col.customers == null)
    out.warnings.push({ line: null, message: "'객수' 열이 없어 객수를 0으로 넣습니다. 객단가 지표가 비게 됩니다." });
  if (!cat && pay && (pay.col.local == null || pay.col.delivery == null))
    out.warnings.push({ line: null, message: "'지역화폐' 또는 '배달' 열이 없어 0으로 넣습니다." });

  out.storeColumn = [...storeVals];
  out.payment.sort((a, b) => a.sales_date.localeCompare(b.sales_date));
  out.category.sort((a, b) => a.sales_date.localeCompare(b.sales_date) || a.category_code.localeCompare(b.category_code));
  if (out.payment.length + out.category.length === 0 && out.errors.length === 0)
    out.errors.push({ line: null, message: "매출 행이 없습니다." });
  return out;
}
