// 업로드 시험용 '가상 홈택스 세금계산서·계산서 목록' 파일 생성 (service_role 읽기 전용, 로컬 전용)
//   node scripts/make-tax-samples.mts   →  ../data/samples/홈택스_*.xlsx
// 홈택스 「목록조회 → 엑셀 내려받기」 양식을 흉내: 제목·조회조건 줄 + '상호'가 두 번 나오는 머리글
// 1) 매입 세금계산서 평내 12/01~12/16: 12/15까지 DB와 동일(건너뜀), 12/16 신규 3건 (1건은 미등록 매입처)
// 2) 매입 계산서(면세) 평내 12/14~12/16: 12/16 신규 4건 (1건은 마이너스 수정계산서)
// 3) 오류 예시: 합계 불일치 1줄, 같은 승인번호 2번, 호평점 사업자번호 1줄
import * as fs from "node:fs";
import { mkdirSync, readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import * as XLSX from "xlsx";
XLSX.set_fs(fs);

const env = Object.fromEntries(
  readFileSync("../.env", "utf8")
    .split("\n")
    .filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]),
);
const sb = createClient(env.SUPABASE_URL, env.SUPABASE_service_role, { auth: { persistSession: false } });
const OUT = "../data/samples";
mkdirSync(OUT, { recursive: true });

type Inv = { approval_no: string; doc_type: string; issue_date: string; counterparty_name: string; counterparty_biz_no: string; item_name: string; supply_amount: number; tax_amount: number; total_amount: number };
const { data: stores } = await sb.from("stores").select("code, name, biz_no");
const PN = stores!.find((s) => s.code === "PN")!;
const HP = stores!.find((s) => s.code === "HP")!;
const { data: inv, error } = await sb.from("tax_invoices").select("approval_no, doc_type, issue_date, counterparty_name, counterparty_biz_no, item_name, supply_amount, tax_amount, total_amount")
  .eq("store_code", "PN").eq("direction", "purchase").gte("issue_date", "2026-12-01").order("issue_date").order("approval_no");
if (error) throw error;
const D = "2026-12-16";
let serial = 99000001;
const ap = (d: string, t: string) => `${d.replace(/-/g, "")}-${t === "tax_invoice" ? "41" : "42"}000000-${String(serial++).padStart(8, "0")}`;
const mk = (doc: string, name: string, biz: string, item: string, supply: number): Inv => {
  const tax = doc === "tax_invoice" ? Math.round(supply * 0.1) : 0;
  return { approval_no: ap(D, doc), doc_type: doc, issue_date: D, counterparty_name: name, counterparty_biz_no: biz, item_name: item, supply_amount: supply, tax_amount: tax, total_amount: supply + tax };
};

const TAX_HEAD = ["작성일자", "승인번호", "발급일자", "전송일자", "공급자사업자등록번호", "종사업장번호", "상호", "대표자명", "주소",
  "공급받는자사업자등록번호", "종사업장번호", "상호", "대표자명", "주소", "합계금액", "공급가액", "세액",
  "전자세금계산서분류", "전자세금계산서종류", "발급유형", "비고", "영수/청구 구분", "품목일자", "품목명", "품목수량", "품목공급가액", "품목세액"];
const INV_HEAD = TAX_HEAD.filter((h) => h !== "세액" && h !== "품목세액").map((h) => h.replace("전자세금계산서", "전자계산서"));

function line(i: Inv, buyer: { name: string; biz_no: string }, withTax: boolean) {
  const row = [i.issue_date, i.approval_no, i.issue_date, i.issue_date, i.counterparty_biz_no, "", i.counterparty_name, "대표자", "경기도 (가상)",
    buyer.biz_no, "", `E플러스마트 ${buyer.name}`, "대표자", "경기 남양주시 (가상)", i.total_amount, i.supply_amount];
  if (withTax) row.push(i.tax_amount);
  row.push(i.total_amount < 0 ? "수정" : "일반", withTax ? "일반" : "면세", "전자발급", "", "청구", i.issue_date, i.item_name, 1, i.supply_amount);
  if (withTax) row.push(i.tax_amount);
  return row;
}
function write(file: string, title: string, head: string[], rows: unknown[][]) {
  const aoa = [[title], ["조회기간", "작성일자 기준", `${rows.length ? rows[0][0] : ""} ~ ${D}`], ["※ 본 자료는 가상(DEMO) 데이터입니다."], [], head, ...rows];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "세금계산서");
  XLSX.writeFile(wb, `${OUT}/${file}`);
  console.log("✓", file, rows.length, "줄");
}

const taxDb = (inv as Inv[]).filter((i) => i.doc_type === "tax_invoice");
const taxNew = [
  mk("tax_invoice", "(주)동서식품유통", "000-81-20131", "가공식품 외", 3218400),
  mk("tax_invoice", "(주)엄마손반찬", "000-81-20141", "반찬류 외", 812700),
  mk("tax_invoice", "(주)새벽베이커리", "000-81-29901", "제과·제빵 외", 456300),
];
write("홈택스_매입세금계산서_평내_20261201-20261216.xlsx", "매입 전자세금계산서 목록조회", TAX_HEAD, [...taxDb, ...taxNew].map((i) => line(i, PN, true)));

const invDb = (inv as Inv[]).filter((i) => i.doc_type === "invoice" && i.issue_date >= "2026-12-14");
const neg = mk("invoice", "(주)구리청과도매", "000-81-20101", "반품(과일) 수정", -86400);
const invNew = [
  mk("invoice", "(주)구리청과도매", "000-81-20101", "청과 외", 1388200),
  mk("invoice", "한빛농산", "000-01-20102", "채소 외", 742500),
  mk("invoice", "대성미트", "000-01-20112", "돈육 외", 1036800),
  neg,
];
write("홈택스_매입계산서_면세_평내_20261214-20261216.xlsx", "매입 전자계산서 목록조회", INV_HEAD, [...invDb, ...invNew].map((i) => line(i, PN, false)));

const bad = taxDb.slice(0, 4).map((i) => line(i, PN, true));
(bad[1][14] as number) += 1000; // 합계금액만 1,000 큼
bad.push(line(taxDb[2], PN, true)); // 같은 승인번호
bad.push(line({ ...taxNew[0], approval_no: ap(D, "tax_invoice") }, HP, true)); // 호평점 계산서
write("오류예시_홈택스_세금계산서.xlsx", "매입 전자세금계산서 목록조회", TAX_HEAD, bad);
