"""기상청 ASOS 일자료(실제 날씨) 수집.

API 키: 설정 > API 설정의 공공데이터포털 인증키 (없으면 .env ASOS_API_KEY) — 공공데이터포털 AsosDalyInfoService
DB 반영 시 추가로: SUPABASE_URL, SUPABASE_service_role

    python3 scripts/fetch_weather.py                       # 2024-11-01 ~ 어제 → data/demo/weather_daily.csv
    python3 scripts/fetch_weather.py --upload              # CSV 저장 + Supabase weather_daily 에 upsert
    python3 scripts/fetch_weather.py --start 2026-12-01 --upload   # 최근분만 갱신

관측소: 남양주에는 ASOS 관측소가 없어 서울(108)을 사용한다 (--station 으로 변경 가능).
API 는 전일(D-1)까지 제공하며, 한 번 호출에 최대 999일을 받는다.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import pandas as pd
from dotenv import load_dotenv

sys.path.insert(0, str(Path(__file__).resolve().parent))
from apikeys import api_key  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "demo" / "weather_daily.csv"
DEFAULT_STATION = 108          # 서울
DEFAULT_START = date(2024, 11, 1)   # 가상 데이터 생성기 내부 시뮬레이션 시작일
CHUNK_DAYS = 900

load_dotenv(ROOT / ".env")

# 기상청 응답 필드 → 테이블 컬럼
FIELDS = {
    "avgTa": "temp_avg", "minTa": "temp_min", "maxTa": "temp_max", "sumRn": "precip_mm",
    "ddMefs": "snow_cm", "avgRhm": "humidity_avg", "avgWs": "wind_avg", "sumSsHr": "sunshine_hr",
}
COLS = ["station_id", "obs_date", "station_name", *FIELDS.values()]


def kst_yesterday() -> date:
    return (datetime.now(timezone(timedelta(hours=9))) - timedelta(days=1)).date()


def fetch(station: int, start: date, end: date) -> list[dict]:
    ep = (os.environ.get("ASOS_ENDPOINT") or "https://apis.data.go.kr/1360000/AsosDalyInfoService").rstrip("/")
    key = api_key("DATA_GO_KR_KEY")
    if not key:
        sys.exit("공공데이터포털 인증키가 없습니다 (설정 > API 설정 또는 .env ASOS_API_KEY).")
    rows: list[dict] = []
    s = start
    while s <= end:
        e = min(end, s + timedelta(days=CHUNK_DAYS - 1))
        q = urllib.parse.urlencode(dict(
            serviceKey=key, pageNo=1, numOfRows=999, dataType="JSON", dataCd="ASOS", dateCd="DAY",
            startDt=s.strftime("%Y%m%d"), endDt=e.strftime("%Y%m%d"), stnIds=station))
        try:
            with urllib.request.urlopen(f"{ep}/getWthrDataList?{q}", timeout=60) as r:
                body = r.read().decode()
        except urllib.error.HTTPError as err:
            sys.exit(f"기상청 API HTTP {err.code}")
        try:
            j = json.loads(body)
        except json.JSONDecodeError:
            sys.exit("기상청 API 응답을 읽지 못했습니다: " + body.replace(key, "***")[:300])
        head = j["response"]["header"]
        if head.get("resultCode") != "00":
            sys.exit(f"기상청 API 오류: {head}")
        items = j["response"].get("body", {}).get("items", {}).get("item", []) or []
        rows.extend(items)
        s = e + timedelta(days=1)
    return rows


def to_frame(items: list[dict], station: int) -> pd.DataFrame:
    recs = []
    for it in items:
        r = {"station_id": station, "obs_date": it["tm"], "station_name": it.get("stnNm") or ""}
        for src, dst in FIELDS.items():
            v = it.get(src)
            r[dst] = float(v) if v not in (None, "", " ") else None
        r["precip_mm"] = r["precip_mm"] or 0.0      # 빈 값 = 강수 없음
        recs.append(r)
    df = pd.DataFrame(recs, columns=COLS).drop_duplicates(["station_id", "obs_date"]).sort_values("obs_date")
    # 기온 결측은 앞뒤 값으로 보간 (드물게 발생)
    for c in ("temp_avg", "temp_min", "temp_max"):
        df[c] = df[c].interpolate(limit_direction="both").round(1)
    return df


def upload(df: pd.DataFrame) -> None:
    url = (os.environ.get("SUPABASE_URL") or "").rstrip("/")
    key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or os.environ.get("SUPABASE_service_role") or ""
    if not url or not key:
        sys.exit(".env 에 SUPABASE_URL 과 SUPABASE_service_role 이 필요합니다.")
    h = {"apikey": key, "Content-Type": "application/json",
         "Prefer": "resolution=merge-duplicates,return=minimal"}
    if key.startswith("eyJ"):
        h["Authorization"] = f"Bearer {key}"
    now = datetime.now(timezone.utc).isoformat()
    recs = json.loads(df.assign(fetched_at=now).to_json(orient="records", force_ascii=False))
    for i in range(0, len(recs), 500):
        data = json.dumps(recs[i:i + 500], ensure_ascii=False).encode()
        r = urllib.request.Request(f"{url}/rest/v1/weather_daily?on_conflict=station_id,obs_date",
                                   data=data, method="POST", headers=h)
        try:
            urllib.request.urlopen(r, timeout=60).read()
        except urllib.error.HTTPError as e:
            sys.exit(f"weather_daily upsert 실패 HTTP {e.code}: {e.read().decode(errors='replace')[:300]}")
    print(f"  Supabase weather_daily upsert {len(recs):,d}건")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--station", type=int, default=DEFAULT_STATION)
    ap.add_argument("--start", type=date.fromisoformat, default=DEFAULT_START)
    ap.add_argument("--end", type=date.fromisoformat, default=None)
    ap.add_argument("--upload", action="store_true", help="Supabase weather_daily 에 upsert")
    a = ap.parse_args()
    end = min(a.end or kst_yesterday(), kst_yesterday())

    df = to_frame(fetch(a.station, a.start, end), a.station)
    if df.empty:
        sys.exit("받은 날씨 데이터가 없습니다.")
    print(f"관측소 {a.station} {df.station_name.iloc[0]} · {df.obs_date.iloc[0]} ~ {df.obs_date.iloc[-1]} · {len(df):,d}일")

    # CSV 는 기존 파일과 합쳐서 저장 (최근분만 받아도 과거 유지)
    if OUT.exists():
        old = pd.read_csv(OUT, dtype={"obs_date": str})
        df_all = pd.concat([old[~old.set_index(["station_id", "obs_date"]).index.isin(
            df.set_index(["station_id", "obs_date"]).index)], df]).sort_values(["station_id", "obs_date"])
    else:
        df_all = df
    df_all.to_csv(OUT, index=False)
    print(f"  {OUT.relative_to(ROOT)} 저장 ({len(df_all):,d}일)")

    if a.upload:
        upload(df)


if __name__ == "__main__":
    main()
