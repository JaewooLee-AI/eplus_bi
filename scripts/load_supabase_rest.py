"""service_role 키로 Supabase REST(PostgREST)를 통해 가상 데이터 적재.

스키마는 먼저 대시보드 SQL Editor 에서 supabase/apply_all.sql 을 실행해 만들어 둔다.
.env 에 필요한 값: SUPABASE_URL, SUPABASE_service_role (또는 SUPABASE_SERVICE_ROLE_KEY)

    python3 scripts/load_supabase_rest.py            # 적재 (테이블이 비어 있어야 함)
    python3 scripts/load_supabase_rest.py --reload   # 기존 데이터 삭제 후 재적재
    python3 scripts/load_supabase_rest.py --check    # 테이블별 행 수 확인
    python3 scripts/load_supabase_rest.py --reload --tables bank_transactions,pos_daily_payment
        # 지정한 테이블만 삭제 후 재적재 (기초 데이터·화면에서 등록한 매입처/고정비는 그대로)
        # 재적재 후 id 시퀀스는 SQL 로 맞춰야 함 (예: 마이그레이션 018 끝부분)
"""
from __future__ import annotations

import argparse
import json
import math
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path

import pandas as pd
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data" / "demo"
TABLES = [
    "stores", "account_categories", "pos_categories", "card_companies", "holidays",
    "bank_accounts", "vendors", "card_fee_contracts", "fixed_costs", "classification_rules",
    "bank_transactions", "card_approvals", "card_settlements", "tax_invoices",
    "pos_daily_payment", "pos_daily_category", "promotions", "demo_anomalies",
]
BATCH = 1000
TEXT_COLS = {"biz_no", "account_no", "approval_no", "counterparty_biz_no", "code", "store_code"}

load_dotenv(ROOT / ".env")
URL = (os.environ.get("SUPABASE_URL") or "").rstrip("/")
KEY = os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or os.environ.get("SUPABASE_service_role") or ""
if not URL or not KEY:
    sys.exit(".env 에 SUPABASE_URL 과 SUPABASE_service_role 이 필요합니다.")


def req(method: str, path: str, body=None, extra: dict | None = None):
    h = {"apikey": KEY, "Content-Type": "application/json"}
    if KEY.startswith("eyJ"):                       # 레거시 JWT 키
        h["Authorization"] = f"Bearer {KEY}"
    h.update(extra or {})
    data = json.dumps(body, ensure_ascii=False).encode() if body is not None else None
    r = urllib.request.Request(f"{URL}/rest/v1/{path}", data=data, method=method, headers=h)
    try:
        with urllib.request.urlopen(r, timeout=120) as resp:
            return resp.status, resp.headers, resp.read()
    except urllib.error.HTTPError as e:
        msg = e.read().decode(errors="replace")[:500]
        sys.exit(f"[{method} {path.split('?')[0]}] HTTP {e.code}: {msg}")


def count(t: str) -> int:
    _, h, _ = req("GET", f"{t}?select=*&limit=1", extra={"Prefer": "count=exact", "Range": "0-0"})
    return int(h.get("Content-Range", "*/0").split("/")[-1])


def records(t: str) -> list[dict]:
    df = pd.read_csv(DATA / f"{t}.csv", dtype={c: str for c in TEXT_COLS}, keep_default_na=True)
    out = []
    for row in df.to_dict("records"):
        rec = {}
        for k, v in row.items():
            if v is None or (isinstance(v, float) and math.isnan(v)):
                rec[k] = None
            elif isinstance(v, float) and v.is_integer() and k not in ("fee_rate", "discount_rate", "area_pyeong"):
                rec[k] = int(v)
            elif hasattr(v, "item"):
                rec[k] = v.item()
            else:
                rec[k] = v
        out.append(rec)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--reload", action="store_true")
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--tables", default="", help="쉼표로 구분한 테이블만 (--reload 와 함께)")
    a = ap.parse_args()
    tables = TABLES
    if a.tables:
        want = [t.strip() for t in a.tables.split(",") if t.strip()]
        bad = [t for t in want if t not in TABLES]
        if bad:
            sys.exit(f"알 수 없는 테이블: {bad}")
        if not a.reload:
            sys.exit("--tables 는 --reload 와 함께 사용합니다.")
        tables = [t for t in TABLES if t in want]

    if a.check:
        for t in TABLES + ["weather_daily"]:
            print(f"  {t:22s} {count(t):>8,d}")
        return
    if a.reload:
        for t in reversed(tables):
            col = pd.read_csv(DATA / f"{t}.csv", nrows=0).columns[0]
            req("DELETE", f"{t}?{col}=not.is.null", extra={"Prefer": "return=minimal"})
        print("  기존 데이터 삭제 완료")
    elif count("bank_transactions"):
        sys.exit("이미 데이터가 있습니다. 다시 넣으려면 --reload 를 사용하세요.")

    for t in tables:
        recs = records(t)
        for i in range(0, len(recs), BATCH):
            req("POST", t, recs[i:i + BATCH], extra={"Prefer": "return=minimal"})
        print(f"  {t:22s} {len(recs):>8,d} rows")
    print("완료")


if __name__ == "__main__":
    main()
