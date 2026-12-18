"""기상청 단기·중기 예보 수집 → Supabase weather_forecast (날짜별 최신 발표로 덮어씀).

API 키: 설정 > API 설정의 공공데이터포털 인증키 (없으면 .env ASOS_API_KEY) — 단기예보·중기예보 활용신청 필요,
      SUPABASE_URL, SUPABASE_service_role

    python3 scripts/fetch_forecast.py           # 수집 + DB 반영
    python3 scripts/fetch_forecast.py --dry     # 수집 결과만 출력

- 단기예보 (VilageFcstInfoService_2.0/getVilageFcst): 오늘~3일 뒤, 5km 격자. 평내점 격자(64,128) 사용
  (퇴계원 64,129 는 사실상 같은 날씨. 광주점 64,123 은 약 25km 남쪽이라 조금 다를 수 있음)
- 중기예보 (MidFcstInfoService): 4~10일 뒤. 육상(강수확률·날씨) 서울·인천·경기 11B00000,
  기온은 서울 11B10101 (과거 관측도 서울 ASOS 108 을 쓰므로 기준을 맞춤)
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from dotenv import load_dotenv

sys.path.insert(0, str(Path(__file__).resolve().parent))
from apikeys import api_key  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")
KST = timezone(timedelta(hours=9))
BASE = "https://apis.data.go.kr/1360000"
GRID = (64, 128)              # 평내점
MID_LAND_REG = "11B00000"     # 서울·인천·경기도
MID_TA_REG = "11B10101"       # 서울


def api(path: str, params: dict, allow_nodata: bool = False) -> list[dict]:
    key = api_key("DATA_GO_KR_KEY")
    if not key:
        sys.exit("공공데이터포털 인증키가 없습니다 (설정 > API 설정 또는 .env ASOS_API_KEY).")
    q = urllib.parse.urlencode(dict(serviceKey=key, dataType="JSON", pageNo=1, numOfRows=1000, **params))
    try:
        with urllib.request.urlopen(f"{BASE}/{path}?{q}", timeout=30) as r:
            body = r.read().decode()
    except urllib.error.HTTPError as e:
        msg = e.read().decode(errors="replace").replace(key, "***")
        if "SERVICE_KEY_IS_NOT_REGISTERED" in msg:
            sys.exit(f"[{path}] 등록되지 않은 서비스키 — 공공데이터포털 활용신청 후 반영(보통 1~2시간)을 기다리세요.")
        sys.exit(f"[{path}] HTTP {e.code}: {msg[:200]}")
    try:
        j = json.loads(body)
    except json.JSONDecodeError:
        sys.exit(f"[{path}] 응답을 읽지 못했습니다: {body.replace(key, '***')[:200]}")
    head = j["response"]["header"]
    if allow_nodata and head.get("resultCode") == "03":  # NO_DATA: 아직 게시 전인 발표 시각
        return []
    if head.get("resultCode") != "00":
        sys.exit(f"[{path}] 오류: {head}")
    items = j["response"].get("body", {}).get("items", {}).get("item", [])
    return items if isinstance(items, list) else [items]


# ---------------------------------------------------------------- 단기예보
SHORT_BASES = ["0200", "0500", "0800", "1100", "1400", "1700", "2000", "2300"]


def latest_short_base(now: datetime) -> datetime:
    t = now - timedelta(minutes=15)                  # 발표 후 약 10분 뒤 제공
    for d in (t.date(), t.date() - timedelta(days=1)):
        for b in reversed(SHORT_BASES):
            bt = datetime.combine(d, datetime.strptime(b, "%H%M").time(), KST)
            if bt <= t:
                return bt
    raise RuntimeError("unreachable")


def amount(v: str, unit: str) -> float:
    """'강수없음' / '1mm 미만' / '30.0~50.0mm' / '50.0mm 이상' / '6.0mm' → 숫자"""
    v = (v or "").strip()
    if not v or "없음" in v:
        return 0.0
    if "미만" in v:
        return 0.5
    nums = [float(x) for x in re.findall(r"\d+(?:\.\d+)?", v)]
    if not nums:
        return 0.0
    if "~" in v and len(nums) >= 2:
        return (nums[0] + nums[1]) / 2
    if "이상" in v:
        return nums[0] * 1.2
    return nums[0]


def fetch_short(now: datetime) -> dict[date, dict]:
    bt = latest_short_base(now)
    items = api("VilageFcstInfoService_2.0/getVilageFcst",
                dict(base_date=bt.strftime("%Y%m%d"), base_time=bt.strftime("%H%M"), nx=GRID[0], ny=GRID[1]))
    by = defaultdict(lambda: defaultdict(list))
    for it in items:
        d = datetime.strptime(it["fcstDate"], "%Y%m%d").date()
        by[d][it["category"]].append(it["fcstValue"])
    out = {}
    for d, c in sorted(by.items()):
        tmp = [float(x) for x in c.get("TMP", [])]
        if len(tmp) < 20 and not (c.get("TMN") and c.get("TMX")):
            continue                                  # 하루가 다 들어있지 않은 날(오늘 일부 등)
        tmin = float(c["TMN"][0]) if c.get("TMN") else min(tmp)
        tmax = float(c["TMX"][0]) if c.get("TMX") else max(tmp)
        pty = {str(x) for x in c.get("PTY", [])}
        sky_codes = [str(x) for x in c.get("SKY", [])]
        if "3" in pty:
            sky = "눈"
        elif "2" in pty:
            sky = "비/눈"
        elif pty & {"1", "4"}:
            sky = "비"
        else:
            cnt = {k: sky_codes.count(k) for k in ("1", "3", "4")}
            sky = {"1": "맑음", "3": "구름많음", "4": "흐림"}[max(cnt, key=cnt.get)] if sky_codes else None
        out[d] = dict(fcst_date=d.isoformat(), source="short", issued_at=bt.isoformat(),
                      temp_min=round(tmin, 1), temp_max=round(tmax, 1),
                      rain_prob=max((int(x) for x in c.get("POP", [])), default=None),
                      precip_mm=round(sum(amount(x, "mm") for x in c.get("PCP", [])), 1),
                      snow_cm=round(sum(amount(x, "cm") for x in c.get("SNO", [])), 1),
                      sky=sky)
    return out


# ---------------------------------------------------------------- 중기예보
def mid_tmfc_candidates(now: datetime) -> list[datetime]:
    """06시·18시 발표 시각을 최신순으로. 게시가 늦어지는 경우가 있어 직전 발표까지 거슬러 올라감."""
    t = now - timedelta(minutes=30)
    out = []
    for back in range(3):
        d = t.date() - timedelta(days=back)
        for h in (18, 6):
            tm = datetime.combine(d, datetime.min.time(), KST).replace(hour=h)
            if tm <= t:
                out.append(tm)
    return out[:4]


def fetch_mid(now: datetime) -> dict[date, dict]:
    for tm in mid_tmfc_candidates(now):
        tmfc = tm.strftime("%Y%m%d%H%M")
        land = api("MidFcstInfoService/getMidLandFcst", dict(regId=MID_LAND_REG, tmFc=tmfc), allow_nodata=True)
        ta = api("MidFcstInfoService/getMidTa", dict(regId=MID_TA_REG, tmFc=tmfc), allow_nodata=True)
        if land and ta:
            land, ta = land[0], ta[0]
            break
        print(f"  중기예보 {tmfc} 발표분 아직 없음 → 이전 발표 사용")
    else:
        sys.exit("중기예보: 최근 발표분을 찾지 못했습니다.")
    out = {}
    for n in range(3, 11):
        d = tm.date() + timedelta(days=n)
        tmin, tmax = ta.get(f"taMin{n}"), ta.get(f"taMax{n}")
        if tmin in (None, "") or tmax in (None, ""):
            continue
        probs = [land.get(k) for k in (f"rnSt{n}Am", f"rnSt{n}Pm", f"rnSt{n}")]
        probs = [int(p) for p in probs if p not in (None, "")]
        wfs = [land.get(k) for k in (f"wf{n}Am", f"wf{n}Pm", f"wf{n}")]
        wfs = [w for w in wfs if w]
        out[d] = dict(fcst_date=d.isoformat(), source="mid", issued_at=tm.isoformat(),
                      temp_min=float(tmin), temp_max=float(tmax),
                      rain_prob=max(probs) if probs else None, precip_mm=None, snow_cm=None,
                      sky=" / ".join(dict.fromkeys(wfs)) or None)
    return out


def upsert(rows: list[dict]) -> None:
    url = (os.environ.get("SUPABASE_URL") or "").rstrip("/")
    key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or os.environ.get("SUPABASE_service_role") or ""
    if not url or not key:
        sys.exit(".env 에 SUPABASE_URL 과 SUPABASE_service_role 이 필요합니다.")
    h = {"apikey": key, "Content-Type": "application/json", "Prefer": "resolution=merge-duplicates,return=minimal"}
    if key.startswith("eyJ"):
        h["Authorization"] = f"Bearer {key}"
    now = datetime.now(timezone.utc).isoformat()
    body = json.dumps([dict(r, fetched_at=now) for r in rows], ensure_ascii=False).encode()
    req = urllib.request.Request(f"{url}/rest/v1/weather_forecast?on_conflict=fcst_date", data=body,
                                 method="POST", headers=h)
    try:
        urllib.request.urlopen(req, timeout=60).read()
    except urllib.error.HTTPError as e:
        sys.exit(f"weather_forecast upsert 실패 HTTP {e.code}: {e.read().decode(errors='replace')[:300]}")
    # 지난 날짜 예보는 정리 (실제 관측은 weather_daily)
    cut = (datetime.now(KST).date() - timedelta(days=3)).isoformat()
    req = urllib.request.Request(f"{url}/rest/v1/weather_forecast?fcst_date=lt.{cut}", method="DELETE", headers=h)
    urllib.request.urlopen(req, timeout=60).read()


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry", action="store_true")
    a = ap.parse_args()
    now = datetime.now(KST)
    short = fetch_short(now)
    mid = fetch_mid(now)
    merged = {**mid, **short}                       # 겹치는 날은 단기예보 우선
    rows = [merged[d] for d in sorted(merged)]
    for r in rows:
        print(f"  {r['fcst_date']} [{r['source']:5s}] {r['temp_min']:>5}~{r['temp_max']:<5}℃ "
              f"강수확률 {r['rain_prob']}% 강수 {r['precip_mm']} 적설 {r['snow_cm']} {r['sky'] or ''}")
    if not a.dry:
        upsert(rows)
        print(f"weather_forecast 반영 {len(rows)}일")


if __name__ == "__main__":
    main()
