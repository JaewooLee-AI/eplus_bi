// 업로드 시험용 '가상 POS 일별 매출' 파일 생성 (service_role 읽기 전용, 로컬 전용)
//   node scripts/make-pos-samples.mts   →  ../data/samples/POS_*.xlsx, *.csv
// 1) 결제수단별 엑셀: 평내 12/01~12/16 (12/15까지 DB와 동일, 12/16 신규), 제목줄·합계줄 포함
// 2) 대분류별 CSV: 평내 12/10~12/16 (12/16 6개 분류 신규)
// 3) 수정본 엑셀: 1)에서 12/14 값만 정정 (→ '값 변경' 1건, 되돌리면 원래 값 복원)
// 4) 오류 예시: 합계 ≠ 카드+현금+지역화폐+배달 인 줄, 미래 날짜 줄
import * as fs from "node:fs";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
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

type Pay = { sales_date: string; customer_count: number; total_sales: number; card_sales: number; cash_sales: number; local_currency_sales: number; delivery_sales: number };
type Cat = { sales_date: string; category_code: string; gross_sales: number; discount_amount: number; net_sales: number };

const { data: pay, error: e1 } = await sb.from("pos_daily_payment").select("*").eq("store_code", "PN").gte("sales_date", "2026-12-01").order("sales_date");
if (e1) throw e1;
const { data: cat, error: e2 } = await sb.from("pos_daily_category").select("*").eq("store_code", "PN").gte("sales_date", "2026-12-10").order("sales_date").order("category_code");
if (e2) throw e2;
const { data: cats } = await sb.from("pos_categories").select("code, name");
const CNAME = Object.fromEntries((cats ?? []).map((c: { code: string; name: string }) => [c.code, c.name]));

const last = (pay as Pay[]).at(-1)!.sales_date;
console.log("DB 평내 결제수단 마지막 날짜:", last);
const D = "2026-12-16";

// 12/16 신규 (대분류 합계 = 결제수단 총매출이 되도록)
const newCat: Cat[] = [
  ["produce", 4120300, 183200],
  ["meat", 3388100, 121500],
  ["seafood", 1298400, 64300],
  ["grocery", 5174800, 233900],
  ["deli", 1086200, 31800],
  ["household", 642900, 18700],
].map(([code, g, d]) => ({ sales_date: D, category_code: code as string, gross_sales: g as number, discount_amount: d as number, net_sales: (g as number) - (d as number) }));
const netSum = newCat.reduce((s, c) => s + c.net_sales, 0);
const card = Math.round(netSum * 0.78), local = 612400, delivery = 287300;
const newPay: Pay = { sales_date: D, customer_count: 452, total_sales: netSum, card_sales: card, cash_sales: netSum - card - local - delivery, local_currency_sales: local, delivery_sales: delivery };

const payRows = [...(pay as Pay[]).filter((p) => p.sales_date < D), newPay];
const payHead = ["영업일자", "점포명", "객수", "총매출", "카드", "현금", "지역화폐", "배달앱"];
const payLine = (p: Pay) => [p.sales_date, "평내점", p.customer_count, p.total_sales, p.card_sales, p.cash_sales, p.local_currency_sales, p.delivery_sales];
const sumRow = (rows: Pay[]) => ["합계", "", ...(["customer_count", "total_sales", "card_sales", "cash_sales", "local_currency_sales", "delivery_sales"] as const).map((k) => rows.reduce((s, r) => s + r[k], 0))];

function writePayXlsx(file: string, rows: (string | number)[][]) {
  const aoa = [["E플러스마트 평내점 일별 결제수단별 매출현황 (DEMO)"], ["조회기간: 2026.12.01 ~ 2026.12.16", "", "", "", "", "", "출력: 2026.12.16"], [], payHead, ...rows];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = [{ wch: 12 }, { wch: 8 }, { wch: 7 }, ...Array(5).fill({ wch: 13 })];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "일별매출");
  XLSX.writeFile(wb, `${OUT}/${file}`);
  console.log("✓", file, rows.length, "줄");
}

/* 1) 결제수단별 */
writePayXlsx("POS_평내_결제수단별_20261201-20261216.xlsx", [...payRows.map(payLine), sumRow(payRows)]);

/* 2) 대분류별 CSV */
const catRows = [...(cat as Cat[]).filter((c) => c.sales_date < D), ...newCat];
const csv = [
  ["판매일자", "매장명", "대분류", "총매출", "할인액", "순매출"].join(","),
  ...catRows.map((c) => [c.sales_date.replace(/-/g, "/"), "평내점", CNAME[c.category_code] ?? c.category_code, c.gross_sales, c.discount_amount, c.net_sales].join(",")),
].join("\r\n");
writeFileSync(`${OUT}/POS_평내_대분류별_20261210-20261216.csv`, "﻿" + csv + "\r\n");
console.log("✓ POS_평내_대분류별_20261210-20261216.csv", catRows.length, "줄");

/* 3) 수정본: 12/14 카드 매출 정정 (+50,000 / 총매출도 +50,000) */
const fixed = payRows.map((p) => (p.sales_date === "2026-12-14" ? { ...p, card_sales: p.card_sales + 50000, total_sales: p.total_sales + 50000 } : p));
const f14 = payRows.find((p) => p.sales_date === "2026-12-14")!;
writePayXlsx("POS_평내_결제수단별_수정본_20261201-20261216.xlsx", [...fixed.map(payLine), sumRow(fixed)]);
console.log("   12/14 총매출", f14.total_sales, "→", f14.total_sales + 50000);

/* 4) 오류 예시 */
const bad = payRows.map(payLine);
(bad[3][4] as number) += 10000; // 4번째 날 카드만 +10,000 → 합계 불일치
bad.push(["2026-12-20", "평내점", 900, 10000000, 8000000, 1500000, 300000, 200000]); // 미래 날짜
writePayXlsx("오류예시_POS_합계불일치.xlsx", bad);
