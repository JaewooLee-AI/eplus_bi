"""KAMIS 농축수산물 소매 시세 수집 → Supabase market_prices (수집일별 스냅숏, 마이그레이션 021)

API 키: 설정 > API 설정의 KAMIS 인증키·ID (없으면 .env KAMIS_CERT_KEY, KAMIS_CERT_ID)
DB: SUPABASE_URL + service_role (.env 또는 GitHub Secrets). 매일 아침 daily-forecast 워크플로가 실행

    .venv/bin/python scripts/fetch_prices.py               # 최근 조사일 수집 → DB
    .venv/bin/python scripts/fetch_prices.py --dry         # 수집만 하고 출력
    .venv/bin/python scripts/fetch_prices.py --json        # DB + web/src/data/prices.json (DB 비었을 때 화면 대체 자료)
    .venv/bin/python scripts/fetch_prices.py --day 2026-12-15

API: 일별 부류별 도·소매가격정보 (action=dailyPriceByCategoryList)
  - 소매(01), 지역 의정부(3113, 남양주와 가장 가까운 조사 지역). 그날 자료가 없으면 서울(1101)
  - 부류: 200 채소, 400 과일, 500 축산, 600 수산
  - 응답 가격: 당일 / 1일 전 / 1주 전 / 2주 전 / 1개월 전 / 1년 전 / 평년
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, timedelta
from pathlib import Path

from dotenv import load_dotenv

sys.path.insert(0, str(Path(__file__).resolve().parent))
from apikeys import _headers, _supabase, api_key  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "web" / "src" / "data" / "prices.json"
load_dotenv(ROOT / ".env")

URL = "https://www.kamis.or.kr/service/price/xml.do"
CATEGORIES = {"200": "채소", "400": "과일", "500": "축산", "600": "수산"}
REGIONS = [("3113", "의정부"), ("1101", "서울")]
LABELS = ["day", "prev_day", "week", "two_weeks", "month", "year", "normal"]


def num(v) -> float | None:
    s = str(v or "").replace(",", "").strip()
    try:
        f = float(s) if s and s != "-" else None
        return f if f else None  # 0 은 미조사
    except ValueError:
        return None


def fetch(cat: str, region: str, day: str | None) -> list[dict]:
    p = {
        "action": "dailyPriceByCategoryList",
        "p_product_cls_code": "01",
        "p_item_category_code": cat,
        "p_country_code": region,
        "p_convert_kg_yn": "N",
        "p_cert_key": api_key("KAMIS_CERT_KEY"),
        "p_cert_id": api_key("KAMIS_CERT_ID"),
        "p_returntype": "json",
    }
    if day:
        p["p_regday"] = day
    # KAMIS 게이트웨이가 요청의 30~40%에 HTTP 500 을 내므로 최대 5번 시도
    for attempt in range(5):
        try:
            with urllib.request.urlopen(f"{URL}?{urllib.parse.urlencode(p)}", timeout=60) as r:
                d = json.loads(r.read().decode("utf-8", "replace"))
            break
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError):
            if attempt == 4:
                # 자료가 없는 지역·부류 조합에서 KAMIS 가 500 을 내는 경우가 있어 '자료 없음'으로 처리
                print(f"  KAMIS 응답 실패 (부류 {cat}, 지역 {region}, {day}) → 자료 없음으로 처리")
                return []
            time.sleep(1 + attempt)
    data = d.get("data") or {}
    if isinstance(data, list):  # 오류 시 ["001"] 형태로 오는 경우
        code = str(data[0]) if data else "001"
        items = []
    else:
        code = str(data.get("error_code", "000"))
        items = data.get("item") or []
    if code == "900":
        sys.exit("KAMIS 인증 실패 (900): KAMIS_CERT_KEY / KAMIS_CERT_ID 를 확인해 주세요.")
    if code not in ("000", "001"):
        raise RuntimeError(f"KAMIS 오류 코드 {code}")
    if isinstance(items, dict):
        items = [items]
    return items


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--day", help="조사일 yyyy-mm-dd (생략 시 최근 조사일)")
    ap.add_argument("--dry", action="store_true", help="수집만 하고 저장하지 않음")
    ap.add_argument("--json", action="store_true", help="web/src/data/prices.json 도 갱신")
    a = ap.parse_args()
    if not api_key("KAMIS_CERT_KEY") or not api_key("KAMIS_CERT_ID"):
        sys.exit("KAMIS 인증키·ID 가 없습니다 (설정 > API 설정에서 입력).")

    # 조사일은 필수 (빠지면 오류 200). 지정이 없으면 오늘부터 하루씩 거슬러 자료가 있는 날을 찾음
    days = [a.day] if a.day else [(date.today() - timedelta(days=n)).isoformat() for n in range(10)]
    rows: list[dict] = []
    src: dict[str, str] = {}
    for cat, cname in CATEGORIES.items():
        # 부류마다: 최근 날짜부터, 가까운 의정부 우선 → 서울. 당일 가격이 '-'(미조사)면 전날로
        found = False
        for day in days:
            for region, rname in REGIONS:
                got = []
                for it in fetch(cat, region, day):
                    prices = {lab: num(it.get(f"dpr{i + 1}")) for i, lab in enumerate(LABELS)}
                    if prices["day"] is None:
                        continue
                    got.append({
                        "cat": cname,
                        "item": it.get("item_name"),
                        "kind": it.get("kind_name"),
                        "rank": it.get("rank"),
                        "unit": it.get("unit"),
                        "date": day,
                        "region": rname,
                        **prices,
                    })
                if got:
                    rows += got
                    src[cname] = f"{rname} {day[5:].replace('-', '/')}"
                    found = True
                    break
            if found:
                break
        if not found:
            print(f"  {cname}: 최근 {len(days)}일 자료 없음")
    if not rows:
        sys.exit("시세 자료를 받지 못했습니다.")
    used = " · ".join(f"{c} {r}" for c, r in src.items())
    latest = max(r["date"] for r in rows)
    print(f"{used} · {latest} 기준 {len(rows)}개 품목")
    if a.dry:
        return
    upload(rows)
    if a.json:
        data = {
            "generatedAt": date.today().isoformat(),
            "source": f"KAMIS 일별 부류별 소매가격 ({used})",
            "date": latest,
            "items": rows,
        }
        OUT.parent.mkdir(parents=True, exist_ok=True)
        OUT.write_text(json.dumps(data, ensure_ascii=False, indent=1))
        print(f"  → {OUT.relative_to(ROOT)}")


def upload(rows: list[dict]) -> None:
    """오늘 수집분으로 market_prices 를 덮어씀 (같은 날 다시 실행해도 중복 없음)"""
    sb = _supabase()
    if not sb:
        sys.exit("SUPABASE_URL / service_role 키가 필요합니다 (.env 또는 GitHub Secrets).")
    url, key = sb
    today = date.today().isoformat()
    out: dict[tuple, dict] = {}
    for r in rows:
        rec = {
            "collected_on": today, "cat": r["cat"], "item": r["item"] or "",
            "kind": r["kind"] or "", "rank": r["rank"] or "", "unit": r["unit"],
            "survey_date": r["date"], "region": r["region"],
            **{lab: r[lab] for lab in LABELS},
        }
        out.setdefault((rec["cat"], rec["item"], rec["kind"], rec["rank"]), rec)  # 같은 키 중복은 첫 행
    h = dict(_headers(key), Prefer="return=minimal")
    try:
        urllib.request.urlopen(urllib.request.Request(
            f"{url}/rest/v1/market_prices?collected_on=eq.{today}", method="DELETE", headers=h), timeout=60).read()
        urllib.request.urlopen(urllib.request.Request(
            f"{url}/rest/v1/market_prices", data=json.dumps(list(out.values()), ensure_ascii=False).encode(),
            method="POST", headers=h), timeout=60).read()
    except urllib.error.HTTPError as e:
        msg = e.read().decode(errors="replace")[:300]
        if e.code == 404 or "market_prices" in msg and "does not exist" in msg:
            sys.exit("market_prices 테이블이 없습니다 — 마이그레이션 021 을 먼저 실행해 주세요.")
        sys.exit(f"market_prices 저장 실패 HTTP {e.code}: {msg}")
    print(f"  → market_prices {today} {len(out)}행 저장")


if __name__ == "__main__":
    main()
