// 업로드 시험용 '가상 카드 승인·정산 내역' 파일 생성 (service_role 읽기 전용, 로컬 전용)
//   node scripts/make-card-samples.mts   →  ../data/samples/카드_*.xlsx, *.csv
// 1) 승인내역(일자별 집계) 엑셀: 평내 12/10~12/16 — 12/15까지 DB와 동일, 12/16 8개 카드사 신규
//    (12/16 순승인 합계 = POS 시험 파일의 12/16 카드매출 11,744,694)
// 2) 승인내역(건별) CSV: 호평 12/16 하루치 거래 — 화면에서 승인일·카드사별로 합쳐짐 (취소 몇 건 포함)
// 3) 정산(입금)내역 엑셀: 평내 매출일 12/10~12/15 — 12/10 등 DB와 같은 건 + 아직 없던 입금분 신규,
//    12/14 롯데 수수료를 일부러 계약률보다 높게 (경고), 12/17 이후 입금 예정분 포함 (경고)
// 4) 오류 예시: 정산 매출−수수료≠입금액 1줄, 모르는 카드사(NH농협카드) 1줄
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

type Appr = { approval_date: string; card_company: string; approval_count: number; approval_amount: number; cancel_amount: number };
type Setl = { approval_date: string; card_company: string; deposit_date: string; sales_amount: number; fee_amount: number; deposit_amount: number };
const CO = ["SH", "KB", "SS", "HD", "LT", "HN", "WR", "BC"];
const NAME: Record<string, string> = { SH: "신한카드", KB: "KB국민카드", SS: "삼성카드", HD: "현대카드", LT: "롯데카드", HN: "하나카드", WR: "우리카드", BC: "비씨카드" };
const LAG: Record<string, number> = { SH: 2, KB: 2, SS: 2, HD: 2, LT: 3, HN: 2, WR: 3, BC: 3 };
const D = "2026-12-16";

const { data: ap, error: e1 } = await sb.from("card_approvals").select("approval_date, card_company, approval_count, approval_amount, cancel_amount")
  .eq("store_code", "PN").gte("approval_date", "2026-12-10").order("approval_date").order("card_company");
if (e1) throw e1;
const { data: fees } = await sb.from("card_fee_contracts").select("card_company, fee_rate").eq("store_code", "PN");
const RATE = Object.fromEntries((fees ?? []).map((f: { card_company: string; fee_rate: number }) => [f.card_company, f.fee_rate]));
const appr = ap as Appr[];

/* 1) 승인내역 (일자별 집계) */
const base15 = appr.filter((a) => a.approval_date === "2026-12-15");
const tot15 = base15.reduce((s, a) => s + a.approval_amount - a.cancel_amount, 0);
const TARGET = 11744694;
let rest = TARGET;
const new16: Appr[] = CO.map((co, i) => {
  const b = base15.find((a) => a.card_company === co)!;
  const net = i === CO.length - 1 ? rest : Math.round(((b.approval_amount - b.cancel_amount) / tot15) * TARGET / 10) * 10;
  rest -= net;
  const cancel = Math.round(b.cancel_amount / 10) * 10 + (i % 3) * 1000;
  return { approval_date: D, card_company: co, approval_count: Math.round(b.approval_count * 1.05), approval_amount: net + cancel, cancel_amount: cancel };
});
const apprRows = [...appr, ...new16];
{
  const aoa = [
    ["카드매출 승인내역 (일자별·카드사별) — DEMO"],
    ["가맹점명: E플러스마트 평내점", "", "", "조회기간: 2026-12-10 ~ 2026-12-16"],
    [],
    ["승인일자", "카드사", "승인건수", "승인금액", "취소금액"],
    ...apprRows.map((a) => [a.approval_date, NAME[a.card_company], a.approval_count, a.approval_amount, a.cancel_amount]),
    ["합계", "", apprRows.reduce((s, a) => s + a.approval_count, 0), apprRows.reduce((s, a) => s + a.approval_amount, 0), apprRows.reduce((s, a) => s + a.cancel_amount, 0)],
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = [{ wch: 12 }, { wch: 12 }, { wch: 9 }, { wch: 14 }, { wch: 12 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "승인내역");
  XLSX.writeFile(wb, `${OUT}/카드_승인내역_평내_20261210-20261216.xlsx`);
  console.log("✓ 카드_승인내역_평내_20261210-20261216.xlsx", apprRows.length, "건 (12/16 순승인", TARGET, ")");
}

/* 2) 승인내역 (건별) — 호평 12/16 */
let seed = 20261216;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const lines: string[] = ["승인일시,가맹점명,카드사,카드번호,승인번호,구분,금액"];
let txCount = 0;
const SHARE: Record<string, number> = { SH: 26, KB: 20, SS: 15, HD: 12, LT: 8, HN: 8, WR: 6, BC: 5 };
for (const co of CO) {
  const k = Math.round(SHARE[co] * 1.6);
  for (let i = 0; i < k; i++) {
    const h = 9 + Math.floor(rnd() * 13), m = Math.floor(rnd() * 60), s = Math.floor(rnd() * 60);
    const amt = Math.round((5000 + rnd() * 80000) / 10) * 10;
    const t = `${D} ${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    const card = `${4000 + Math.floor(rnd() * 5000)}-****-****-${1000 + Math.floor(rnd() * 8999)}`;
    const no = String(10000000 + Math.floor(rnd() * 89999999));
    lines.push([t, "E플러스마트 호평점", NAME[co], card, no, "승인", amt].join(","));
    txCount++;
    if (i % 17 === 5) { lines.push([t.replace(/:\d\d$/, ":59"), "E플러스마트 호평점", NAME[co], card, no, "취소", -amt].join(",")); txCount++; }
  }
}
writeFileSync(`${OUT}/카드_승인내역_건별_호평_20261216.csv`, "﻿" + lines.join("\r\n") + "\r\n");
console.log("✓ 카드_승인내역_건별_호평_20261216.csv", txCount, "줄");

/* 3) 정산(입금)내역 — 평내 매출일 12/10~12/15 */
const dow = (d: string) => new Date(d + "T00:00:00Z").getUTCDay();
const addDays = (d: string, k: number) => { const x = new Date(d + "T00:00:00Z"); x.setUTCDate(x.getUTCDate() + k); return x.toISOString().slice(0, 10); };
const deposit = (d: string, lag: number) => {
  let x = d;
  while (dow(x) === 0 || dow(x) === 6) x = addDays(x, -1); // 주말 승인 = 직전 영업일 기준
  for (let i = 0; i < lag; ) { x = addDays(x, 1); if (dow(x) !== 0 && dow(x) !== 6) i++; }
  return x;
};
const { data: sdb } = await sb.from("card_settlements").select("approval_date, card_company, deposit_date, sales_amount, fee_amount, deposit_amount")
  .eq("store_code", "PN").gte("approval_date", "2026-12-10");
const have = new Map((sdb as Setl[]).map((s) => [`${s.approval_date}|${s.card_company}`, s]));
const setl: Setl[] = appr.filter((a) => a.approval_date <= "2026-12-15").map((a) => {
  const h = have.get(`${a.approval_date}|${a.card_company}`);
  if (h) return h;
  const sales = a.approval_amount - a.cancel_amount;
  let fee = Math.round(sales * RATE[a.card_company]);
  if (a.approval_date === "2026-12-14" && a.card_company === "LT") fee = Math.round(sales * (RATE.LT + 0.001));
  return { approval_date: a.approval_date, card_company: a.card_company, deposit_date: deposit(a.approval_date, LAG[a.card_company]), sales_amount: sales, fee_amount: fee, deposit_amount: sales - fee };
});
const setlHead = ["매출일자", "카드사", "입금예정일", "매출건수", "매출금액", "수수료", "입금액"];
const setlLine = (s: Setl) => [s.approval_date, NAME[s.card_company], s.deposit_date, appr.find((a) => a.approval_date === s.approval_date && a.card_company === s.card_company)?.approval_count ?? 0, s.sales_amount, s.fee_amount, s.deposit_amount];
function writeSetl(file: string, rows: unknown[][]) {
  const aoa = [["카드매출 입금내역 — DEMO"], ["가맹점명: E플러스마트 평내점"], [], setlHead, ...rows];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = [{ wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 9 }, { wch: 13 }, { wch: 10 }, { wch: 13 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "입금내역");
  XLSX.writeFile(wb, `${OUT}/${file}`);
  console.log("✓", file, rows.length, "줄");
}
writeSetl("카드_정산내역_평내_매출일20261210-20261215.xlsx", setl.map(setlLine));
console.log("   DB에 이미 있는 건", setl.filter((s) => have.has(`${s.approval_date}|${s.card_company}`)).length, "/ 입금 예정(12/17~)", setl.filter((s) => s.deposit_date > D).length);

/* 4) 오류 예시 */
const bad = setl.slice(0, 6).map(setlLine);
(bad[2][6] as number) -= 1000; // 입금액 1,000원 모자람
bad.push(["2026-12-14", "NH농협카드", "2026-12-16", 10, 300000, 5700, 294300]);
writeSetl("오류예시_카드정산_입금액불일치.xlsx", bad);
