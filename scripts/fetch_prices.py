"""KAMIS 농축수산물 소매 시세 수집 → web/src/data/prices.json

API 키: 설정 > API 설정의 KAMIS 인증키·ID (없으면 .env KAMIS_CERT_KEY, KAMIS_CERT_ID)

    .venv/bin/python scripts/fetch_prices.py               # 최근 조사일
    .venv/bin/python scripts/fetch_prices.py --day 2026-12-15

API: 일별 부류별 도·소매가격정보 (action=dailyPriceByCategoryList)
  - 소매(01), 지역 의정부(3113, 남양주와 가장 가까운 조사 지역). 자료가 없으면 서울(1101)
  - 부류: 200 채소, 400 과일, 500 축산, 600 수산
  - 응답 가격: 당일 / 1일 전 / 1주 전 / 2주 전 / 1개월 전 / 1년 전 / 평년
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.parse
import urllib.request
from datetime import date
from pathlib import Path

from dotenv import load_dotenv

sys.path.insert(0, str(Path(__file__).resolve().parent))
from apikeys import api_key  # noqa: E402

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
        return float(s) if s and s != "-" else None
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
    with urllib.request.urlopen(f"{URL}?{urllib.parse.urlencode(p)}", timeout=60) as r:
        d = json.loads(r.read().decode("utf-8", "replace"))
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
    a = ap.parse_args()
    if not api_key("KAMIS_CERT_KEY") or not api_key("KAMIS_CERT_ID"):
        sys.exit("KAMIS 인증키·ID 가 없습니다 (설정 > API 설정에서 입력).")

    rows: list[dict] = []
    used_region = None
    for region, rname in REGIONS:
        rows = []
        for cat, cname in CATEGORIES.items():
            for it in fetch(cat, region, a.day):
                prices = {lab: num(it.get(f"dpr{i + 1}")) for i, lab in enumerate(LABELS)}
                if prices["day"] is None:
                    continue
                rows.append({
                    "cat": cname,
                    "item": it.get("item_name"),
                    "kind": it.get("kind_name"),
                    "rank": it.get("rank"),
                    "unit": it.get("unit"),
                    "date": it.get("day1"),
                    **prices,
                })
        if rows:
            used_region = rname
            break
        print(f"  {rname}: 자료 없음 → 다음 지역")
    if not rows:
        sys.exit("시세 자료를 받지 못했습니다.")
    data = {
        "generatedAt": date.today().isoformat(),
        "source": f"KAMIS 일별 부류별 소매가격 ({used_region})",
        "date": rows[0]["date"],
        "items": rows,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(data, ensure_ascii=False, indent=1))
    print(f"{used_region} {data['date']} 기준 {len(rows)}개 품목 → {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
