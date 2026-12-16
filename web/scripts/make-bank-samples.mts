// 업로드 시험용 '가상 은행 거래내역' 파일 생성 (service_role 읽기 전용, 로컬 전용)
//   node scripts/make-bank-samples.mts   →  ../data/samples/*.xlsx, *.csv
// 1) 농협 엑셀 형태: 평내 매출입금, 12/01~12/16 (12/15까지는 DB와 동일 = 중복, 12/16 카드입금 신규), 최신순
// 2) 기업은행 CSV 형태: 평내 매입결제, 12/10~12/16 (12/16 매입대금 출금 신규), 거래일자·거래시간 분리
// 3) 오류 예시: 1)과 같은 내용에서 잔액 한 칸을 틀리게 바꾼 파일 (검사에서 막혀야 함)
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

type Tx = { tx_datetime: string; description: string; counterparty: string; deposit: number; withdrawal: number; balance: number; memo: string | null };

async function load(account: number, from: string): Promise<Tx[]> {
  const { data, error } = await sb
    .from("bank_transactions")
    .select("tx_datetime, description, counterparty, deposit, withdrawal, balance, memo")
    .eq("account_id", account)
    .gte("tx_date", from)
    .order("tx_datetime")
    .order("id");
  if (error) throw error;
  return (data as Tx[]).map((t) => ({ ...t, tx_datetime: t.tx_datetime.replace("T", " ") }));
}

/** 마지막 잔액에서 이어지는 신규 거래 */
function extend(base: Tx[], items: Omit<Tx, "balance" | "memo">[]): Tx[] {
  let bal = base[base.length - 1].balance;
  return items.map((t) => {
    bal = bal + t.deposit - t.withdrawal;
    return { ...t, balance: bal, memo: null };
  });
}

const D = "2026-12-16";
const dot = (s: string) => s.replace(/-/g, ".");

/* 1) 농협 — 평내 매출입금 (account 1) */
const a1 = await load(1, "2026-12-01");
const a1new = extend(a1, [
  { tx_datetime: `${D} 05:18:42`, description: "카드입금", counterparty: "KB국민카드", deposit: 6934210, withdrawal: 0 },
  { tx_datetime: `${D} 05:47:03`, description: "카드입금", counterparty: "BC카드", deposit: 772480, withdrawal: 0 },
  { tx_datetime: `${D} 05:56:19`, description: "카드입금", counterparty: "신한카드", deposit: 8155930, withdrawal: 0 },
  { tx_datetime: `${D} 06:10:27`, description: "카드입금", counterparty: "롯데카드", deposit: 994120, withdrawal: 0 },
  { tx_datetime: `${D} 07:48:55`, description: "카드입금", counterparty: "삼성카드", deposit: 5872640, withdrawal: 0 },
  { tx_datetime: `${D} 07:52:11`, description: "카드입금", counterparty: "현대카드", deposit: 4410380, withdrawal: 0 },
  { tx_datetime: `${D} 08:03:36`, description: "카드입금", counterparty: "하나카드", deposit: 3388070, withdrawal: 0 },
  { tx_datetime: `${D} 08:06:02`, description: "카드입금", counterparty: "우리카드", deposit: 815590, withdrawal: 0 },
  { tx_datetime: `${D} 10:21:47`, description: "타행입금", counterparty: "경기지역화폐", deposit: 1012300, withdrawal: 0 },
  { tx_datetime: `${D} 10:58:14`, description: "무통장입금", counterparty: "시재입금", deposit: 1350000, withdrawal: 0 },
]);
const nh = [...a1, ...a1new].reverse(); // 농협 인터넷뱅킹: 최신순
const nhSheet = (rows: Tx[]) =>
  XLSX.utils.aoa_to_sheet([
    ["거래내역조회"],
    ["※ 가상 데이터 (DEMO) — 업로드 시험용"],
    ["계좌번호", "999-0101-1101-01", "", "예금주", "(주)이플러스마트"],
    ["조회기간", "2026.12.01 ~ 2026.12.16"],
    [],
    ["번호", "거래일시", "적요", "기재내용", "찾으신금액(원)", "맡기신금액(원)", "거래후잔액(원)", "거래점", "메모"],
    ...rows.map((t, i) => [
      i + 1,
      dot(t.tx_datetime),
      t.description,
      t.counterparty,
      t.withdrawal ? t.withdrawal.toLocaleString("ko-KR") : "0",
      t.deposit ? t.deposit.toLocaleString("ko-KR") : "0",
      t.balance.toLocaleString("ko-KR"),
      "평내",
      t.memo ?? "",
    ]),
    [],
    ["합계", "", "", "", "", "", "", "", ""],
  ]);
const wb1 = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb1, nhSheet(nh), "거래내역");
XLSX.writeFile(wb1, `${OUT}/농협_평내매출입금_20261201-20261216.xlsx`);

/* 3) 오류 예시 — 잔액 한 칸 오기 */
const broken = nh.map((t) => ({ ...t }));
broken[3].balance += 10000;
const wb3 = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb3, nhSheet(broken), "거래내역");
XLSX.writeFile(wb3, `${OUT}/오류예시_잔액불일치_농협.xlsx`);

/* 2) 기업은행 CSV — 평내 매입결제 (account 2) */
const a2 = await load(2, "2026-12-10");
const a2new = extend(a2, [
  { tx_datetime: `${D} 09:55:31`, description: "CMS", counterparty: "(주)에스원", deposit: 0, withdrawal: 132000 },
  { tx_datetime: `${D} 10:31:08`, description: "타행이체", counterparty: "구리청과", deposit: 0, withdrawal: 1874300 },
  { tx_datetime: `${D} 14:12:26`, description: "타행이체", counterparty: "남양주정육", deposit: 0, withdrawal: 985000 },
]);
const csvRows = [
  ["거래일자", "거래시간", "구분", "내용", "출금", "입금", "잔액", "비고"],
  ...[...a2, ...a2new].map((t) => [
    t.tx_datetime.slice(0, 10),
    t.tx_datetime.slice(11, 19),
    t.description,
    t.counterparty,
    String(t.withdrawal),
    String(t.deposit),
    String(t.balance),
    t.memo ?? "",
  ]),
];
const csv = csvRows.map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(",")).join("\r\n");
writeFileSync(`${OUT}/기업은행_평내매입결제_20261210-20261216.csv`, "﻿" + csv, "utf8");

console.log(`농협: ${nh.length}건 (신규 ${a1new.length}) / 기업: ${a2.length + a2new.length}건 (신규 ${a2new.length}) / 오류예시 1건 → ${OUT}`);
