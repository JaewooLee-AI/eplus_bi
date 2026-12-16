"""호스팅 Supabase 에 스키마 적용 및 가상 데이터 적재.

준비:
    1) .env.example 을 .env 로 복사하고 SUPABASE_DB_URL 을 채운다
       (대시보드 → Connect → Session pooler 연결 문자열, 비밀번호 포함)
    2) pip install -r requirements.txt

사용:
    python3 scripts/load_supabase.py --migrate          # 스키마(마이그레이션) 적용 + 데이터 적재
    python3 scripts/load_supabase.py                    # 데이터만 적재 (테이블이 비어 있어야 함)
    python3 scripts/load_supabase.py --reload           # 기존 데이터 삭제 후 재적재
    python3 scripts/load_supabase.py --check            # 테이블별 행 수만 확인
"""
from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

import psycopg
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data" / "demo"
MIGRATIONS = ROOT / "supabase" / "migrations"

# FK 순서대로
TABLES = [
    "stores", "account_categories", "pos_categories", "card_companies", "holidays",
    "bank_accounts", "vendors", "card_fee_contracts", "fixed_costs", "classification_rules",
    "bank_transactions", "card_approvals", "card_settlements", "tax_invoices",
    "pos_daily_payment", "pos_daily_category", "promotions", "demo_anomalies",
]


def connect() -> psycopg.Connection:
    load_dotenv(ROOT / ".env")
    url = os.environ.get("SUPABASE_DB_URL")
    if not url:
        sys.exit("SUPABASE_DB_URL 이 없습니다. .env.example 을 참고해 .env 를 만드세요.")
    return psycopg.connect(url, autocommit=False, connect_timeout=15)


def migrate(conn):
    for f in sorted(MIGRATIONS.glob("*.sql")):
        print(f"  마이그레이션 적용: {f.name}")
        conn.execute(f.read_text(encoding="utf-8"))


def load(conn, reload: bool):
    with conn.cursor() as cur:
        if reload:
            cur.execute("truncate " + ", ".join(f"public.{t}" for t in TABLES) + " restart identity cascade")
        else:
            cur.execute("select count(*) from public.bank_transactions")
            if cur.fetchone()[0]:
                sys.exit("이미 데이터가 있습니다. 다시 넣으려면 --reload 를 사용하세요.")
        for t in TABLES:
            path = DATA / f"{t}.csv"
            header = path.open(encoding="utf-8").readline().strip()
            with path.open("rb") as fh, cur.copy(
                    f"copy public.{t} ({header}) from stdin with (format csv, header true)") as cp:
                while chunk := fh.read(1 << 20):
                    cp.write(chunk)
            print(f"  {t:22s} {cur.rowcount:>8,d} rows")
        cur.execute("select setval('public.classification_rules_id_seq', "
                    "(select coalesce(max(id), 1) from public.classification_rules))")


def check(conn):
    with conn.cursor() as cur:
        for t in TABLES:
            cur.execute(f"select count(*) from public.{t}")
            print(f"  {t:22s} {cur.fetchone()[0]:>8,d}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--migrate", action="store_true", help="supabase/migrations/*.sql 적용")
    ap.add_argument("--reload", action="store_true", help="기존 데이터 삭제 후 재적재")
    ap.add_argument("--check", action="store_true", help="행 수만 확인")
    a = ap.parse_args()
    with connect() as conn:
        if a.check:
            check(conn)
            return
        if a.migrate:
            migrate(conn)
        load(conn, a.reload)
        conn.commit()
        print("완료 (커밋됨)")


if __name__ == "__main__":
    main()
