import "server-only";
import { findHeader, isBlankRow, isTotalRow, readGrid, toDateParts, toNumber, validDate } from "./common";
import type { ParseIssue } from "./bank-parse";

/**
 * 홈택스 「전자(세금)계산서 목록조회 → 엑셀 내려받기」 파일 → 표준 행.
 * 머리글 예: 작성일자 · 승인번호 · 발급일자 · 공급자사업자등록번호 · 종사업장번호 · 상호 · 대표자명 · …
 *           · 공급받는자사업자등록번호 · … · 상호 · … · 합계금액 · 공급가액 · 세액 · … · 품목명 …
 * '상호'가 공급자·공급받는자 두 번 나오므로 앞쪽 = 공급자, 뒤쪽 = 공급받는자로 읽는다.
 * 매입/매출 방향은 화면(서버 액션)에서 지점 사업자번호와 비교해 정한다.
 */

export type TaxRow = {
  line: number;
  approval_no: string;
  issue_date: string;
  supplier_biz_no: string;
  supplier_name: string;
  buyer_biz_no: string;
  buyer_name: string;
  item_name: string;
  supply_amount: number;
  tax_amount: number;
  total_amount: number;
};

export type ParsedTaxFile = {
  rows: TaxRow[];
  docType: "tax_invoice" | "invoice" | null; // 세금계산서 / 계산서(면세)
  titleDirection: "purchase" | "sales" | null; // 제목 줄의 '매입'·'매출'
  errors: ParseIssue[];
  warnings: ParseIssue[];
  headerLine: number | null;
  columns: Record<string, string>;
  sheetName: string | null;
  titleText: string[];
};

type TF = "date" | "approvalNo" | "supplierBiz" | "supplierName" | "buyerBiz" | "buyerName" | "total" | "supply" | "tax" | "item";

// 객체 키 순서가 곧 열 배정 순서 — supplierName 이 buyerName 보다 먼저 와야 첫 번째 '상호'를 가져감
const TAX: Record<TF, string[]> = {
  date: ["작성일자", "작성일", "발행일자"],
  approvalNo: ["승인번호", "국세청승인번호", "전자세금계산서승인번호"],
  supplierBiz: ["공급자사업자등록번호", "공급자사업자번호", "공급자등록번호"],
  supplierName: ["상호", "공급자상호", "공급자상호명"],
  buyerBiz: ["공급받는자사업자등록번호", "공급받는자사업자번호", "공급받는자등록번호"],
  buyerName: ["상호", "공급받는자상호", "공급받는자상호명"],
  total: ["합계금액", "합계", "총금액"],
  supply: ["공급가액", "공급금액"],
  tax: ["세액", "부가세", "부가가치세"],
  item: ["품목명", "품명", "품목"],
};
const LABEL: Record<TF, string> = {
  date: "작성일자",
  approvalNo: "승인번호",
  supplierBiz: "공급자 사업자번호",
  supplierName: "공급자 상호",
  buyerBiz: "공급받는자 사업자번호",
  buyerName: "공급받는자 상호",
  total: "합계금액",
  supply: "공급가액",
  tax: "세액",
  item: "품목명",
};

const APPROVAL_RE = /^\d{8}-?\d{8}-?\d{8}$/;
const bizNo = (v: unknown) => {
  const d = String(v ?? "").replace(/\D/g, "");
  return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 5)}-${d.slice(5)}` : String(v ?? "").trim();
};
const approvalNo = (v: unknown) => {
  const d = String(v ?? "").replace(/\s/g, "");
  if (!APPROVAL_RE.test(d)) return null;
  const x = d.replace(/-/g, "");
  return `${x.slice(0, 8)}-${x.slice(8, 16)}-${x.slice(16)}`;
};

export function parseTaxFile(data: Uint8Array, fileName: string, today: string): ParsedTaxFile {
  const out: ParsedTaxFile = {
    rows: [],
    docType: null,
    titleDirection: null,
    errors: [],
    warnings: [],
    headerLine: null,
    columns: {},
    sheetName: null,
    titleText: [],
  };
  const g = readGrid(data, fileName);
  if ("error" in g) {
    out.errors.push({ line: null, message: g.error });
    return out;
  }
  out.sheetName = g.sheetName;
  const grid = g.grid;

  const hdr = findHeader<TF>(
    grid,
    TAX,
    (f) => f.date != null && f.approvalNo != null && f.supplierBiz != null && f.buyerBiz != null && (f.total != null || f.supply != null),
  );
  if (!hdr) {
    out.errors.push({
      line: null,
      message:
        "머리글 행을 찾지 못했습니다. 홈택스 목록조회 엑셀처럼 '작성일자·승인번호·공급자사업자등록번호·공급받는자사업자등록번호·합계금액(또는 공급가액)' 열이 있어야 합니다.",
    });
    return out;
  }
  out.headerLine = hdr.index + 1;
  const header = grid[hdr.index] ?? [];
  for (const [f, idx] of Object.entries(hdr.col) as [TF, number][]) out.columns[LABEL[f]] = String(header[idx] ?? "");
  for (let i = 0; i < hdr.index; i++) for (const c of grid[i] ?? []) if (c != null && String(c).trim()) out.titleText.push(String(c).trim());

  // 종류·방향: 제목 줄 → 없으면 세액 열 유무
  const title = out.titleText.join(" ").replace(/\s/g, "") + " " + fileName.replace(/\s/g, "");
  out.docType = /세금계산서/.test(title) ? "tax_invoice" : /계산서/.test(title) ? "invoice" : hdr.col.tax != null ? "tax_invoice" : "invoice";
  out.titleDirection = /매입/.test(title) ? "purchase" : /매출/.test(title) ? "sales" : null;

  const at = (r: unknown[], idx: number | undefined) => (idx != null ? r[idx] : null);
  const c = hdr.col;
  const seen = new Map<string, number>();
  let amended = 0;

  for (let i = hdr.index + 1; i < grid.length; i++) {
    const r = grid[i] ?? [];
    const line = i + 1;
    if (isBlankRow(r) || isTotalRow(r)) continue;
    const ap = approvalNo(at(r, c.approvalNo));
    if (!ap) {
      out.errors.push({ line, message: `승인번호를 읽을 수 없습니다: "${at(r, c.approvalNo) ?? ""}" (예: 20261215-41000000-00001234)` });
      continue;
    }
    if (seen.has(ap)) {
      out.errors.push({ line, message: `같은 승인번호가 두 번 나옵니다 (${seen.get(ap)}행과 같음): ${ap}` });
      continue;
    }
    const dp = toDateParts(at(r, c.date));
    if (!dp || !validDate(dp.date)) {
      out.errors.push({ line, message: `작성일자를 읽을 수 없습니다: "${at(r, c.date) ?? ""}"` });
      continue;
    }
    if (dp.date > today) {
      out.errors.push({ line, message: `미래 작성일자입니다: ${dp.date}` });
      continue;
    }
    let supply = c.supply != null ? toNumber(at(r, c.supply)) : null;
    const tax = c.tax != null ? toNumber(at(r, c.tax)) : 0;
    let total = c.total != null ? toNumber(at(r, c.total)) : null;
    if ((c.supply != null && supply == null) || tax == null || (c.total != null && total == null)) {
      out.errors.push({ line, message: "금액이 숫자가 아닙니다." });
      continue;
    }
    if (total == null) total = supply! + tax;
    if (supply == null) supply = total - tax;
    if (supply + tax !== total) {
      out.errors.push({ line, message: `공급가액 ${supply.toLocaleString()} + 세액 ${tax.toLocaleString()} ≠ 합계금액 ${total.toLocaleString()}` });
      continue;
    }
    if (out.docType === "invoice" && tax !== 0) {
      out.errors.push({ line, message: `계산서(면세)인데 세액이 있습니다 (${tax.toLocaleString()}). 세금계산서 파일인지 확인하세요.` });
      continue;
    }
    if (out.docType === "tax_invoice" && supply !== 0 && Math.abs(tax - Math.round(supply * 0.1)) > Math.max(10, Math.abs(supply) * 0.001))
      out.warnings.push({ line, message: `세액 ${tax.toLocaleString()}이 공급가액의 10%(${Math.round(supply * 0.1).toLocaleString()})와 다릅니다 — 영세율·면세 품목이 섞였는지 확인` });
    if (total < 0) amended++;
    seen.set(ap, line);
    out.rows.push({
      line,
      approval_no: ap,
      issue_date: dp.date,
      supplier_biz_no: bizNo(at(r, c.supplierBiz)),
      supplier_name: String(at(r, c.supplierName) ?? "").trim(),
      buyer_biz_no: bizNo(at(r, c.buyerBiz)),
      buyer_name: String(at(r, c.buyerName) ?? "").trim(),
      item_name: String(at(r, c.item) ?? "").trim(),
      supply_amount: supply,
      tax_amount: tax,
      total_amount: total,
    });
  }
  if (amended) out.warnings.push({ line: null, message: `금액이 음수인 수정(마이너스) 계산서 ${amended}건이 들어 있습니다. 원래 계산서와 합쳐 원가에 반영됩니다.` });
  out.rows.sort((a, b) => a.issue_date.localeCompare(b.issue_date) || a.approval_no.localeCompare(b.approval_no));
  if (out.rows.length === 0 && out.errors.length === 0) out.errors.push({ line: null, message: "세금계산서 행이 없습니다." });
  return out;
}
