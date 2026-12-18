"""상권 데이터 수집 → web/src/data/area.json (월 1회 정도 실행, 결과 파일을 커밋)

API 키: 설정 > API 설정 (없으면 .env) — 공공데이터포털 인증키(ASOS_API_KEY, 서비스마다 활용신청),
        SGIS 서비스 ID·보안 Key(SERVICE_ID, SECRET_KEY)

    .venv/bin/python scripts/fetch_area.py

수집 항목 (활용신청이 안 된 서비스는 건너뛰고 화면에 "준비 중"으로 표시):
  1) 소상공인시장진흥공단_상가(상권)정보 — 지점 위치(행정동 상가 밀집 중심), 반경 1km 경쟁 점포
  2) SGIS 총조사 — 행정동 인구·평균 연령·0~14세/15~64세/65세 이상·가구·1인 가구 (매년)
  3) 국토교통부_아파트 매매 실거래가 자료 — 최근 12개월 행정동(법정동) 평균 ㎡당 가격 (소득 수준 대리 지표)

지점 위치: 실제 주소 좌표가 있으면 그 좌표(광주점 = 경기 광주시 벌원길 64-4, SGIS 지오코딩),
없으면 행정동 소매·음식 점포 좌표의 중앙값을 쓴다 (평내·퇴계원은 아직 가상 위치).
"""
from __future__ import annotations

import json
import math
import os
import statistics as st
import sys
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from dotenv import load_dotenv

sys.path.insert(0, str(Path(__file__).resolve().parent))
from apikeys import api_key  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "web" / "src" / "data" / "area.json"
load_dotenv(ROOT / ".env")
KEY = api_key("DATA_GO_KR_KEY")

STORES = [
    # 지점코드, 행정동 이름, 행정동 코드(상가정보 8자리), 실거래가 법정동 이름에 들어가는 글자,
    # 시군구 코드(실거래가 LAWD_CD), 실제 위치 (위도, 경도) — 없으면 행정동 상가 밀집 중심
    ("PN", "평내동", "41360520", "평내", "41360", None),
    ("HP", "탄벌동", "41610550", "탄벌", "41610", (37.415535, 127.247504)),  # 광주점: 경기 광주시 벌원길 64-4
    ("TG", "퇴계원읍", "41360265", "퇴계원", "41360", None),
]
# SGIS 행정동 코드 (남양주 31130, 광주 31250)
SGIS_CD = {"PN": "31130520", "HP": "31250570", "TG": "31130160"}
RADIUS = 1000

# 경쟁 점포 묶음 (상가정보 소분류명 기준)
GROUPS = {
    "마트·슈퍼": ["슈퍼마켓", "대형마트", "백화점", "식료품 소매업"],
    "편의점": ["편의점"],
    "신선 전문점": ["정육점", "채소/과일 소매업", "수산물 소매업", "반찬/식료품 소매업", "건어물/젓갈 소매업", "곡물/잡곡 소매업", "떡/한과 소매업"],
}


# 상가정보 "슈퍼마켓"에 섞여 있는 아이스크림·과자 무인점 등 제외
NOISE = ["아이스", "과자", "캔디", "무인", "담배", "주류", "와인"]
OWN = ["E플러스", "이플러스", "e플러스"]  # 우리 지점 (가상 지점이지만 같은 이름 점포는 경쟁에서 제외)
# 체인·대형 (이름 기준, 면적 정보가 없어 이름으로만 구분)
CHAIN = ["이마트에브리데이", "이마트24", "이마트 ", "홈플러스", "롯데", "GS더프레시", "GS수퍼", "하나로", "농협", "식자재", "노브랜드", "킴스클럽",
         "탑마트", "메가마트", "한살림", "생협", "초록마트", "올가", "자연드림", "마트킹", "세계로마트", "코스트코", "트레이더스", "쿠팡"]


def group_of(scls: str) -> str | None:
    for g, names in GROUPS.items():
        if scls in names:
            return g
    return None


class NotRegistered(Exception):
    pass


def call(url: str, params: dict) -> dict:
    q = urllib.parse.urlencode({"serviceKey": KEY, **params})
    try:
        for attempt in range(2):  # 공공 API 일시 지연 대비 1회 재시도
            try:
                with urllib.request.urlopen(f"{url}?{q}", timeout=60) as r:
                    body = r.read().decode("utf-8", "replace")
                break
            except (TimeoutError, urllib.error.URLError) as e:
                if isinstance(e, urllib.error.HTTPError) or attempt == 1:
                    raise
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", "replace")
        if "NOT_REGISTERED" in body or "등록되지 않은" in body:
            raise NotRegistered(url.rsplit("/", 2)[-2]) from None
        raise RuntimeError(f"HTTP {e.code}: {body[:200].replace(KEY, '***')}") from None
    if "NOT_REGISTERED" in body or "등록되지 않은" in body:
        raise NotRegistered(url.rsplit("/", 2)[-2])
    try:
        return json.loads(body)
    except json.JSONDecodeError:
        raise RuntimeError(f"JSON 아님: {body[:200].replace(KEY, '***')}") from None


def dist_m(lat1, lon1, lat2, lon2) -> float:
    r = 6371000
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


# ---------------------------------------------------------------- 1) 상가정보
SDSC = "https://apis.data.go.kr/B553077/api/open/sdsc2"


def paged(op: str, **p) -> tuple[list[dict], str | None]:
    rows: list[dict] = []
    stdr = None
    page = 1
    while True:
        d = call(f"{SDSC}/{op}", {**p, "type": "json", "numOfRows": 1000, "pageNo": page})
        body = d.get("body") or {}
        items = body.get("items") or []
        rows += items
        stdr = (d.get("header") or {}).get("stdrYm") or stdr
        if len(rows) >= int(body.get("totalCount") or 0) or not items:
            break
        page += 1
    return rows, stdr


def area_stores() -> tuple[list[dict], str | None]:
    out = []
    stdr = None
    for code, dong, adong, _, _, fixed in STORES:
        inside, stdr = paged("storeListInDong", divId="adongCd", key=adong)
        if fixed:
            lat, lon = fixed
        else:
            pts = [(float(i["lat"]), float(i["lon"])) for i in inside if i.get("indsLclsNm") in ("소매", "음식")]
            lat = st.median(p[0] for p in pts)
            lon = st.median(p[1] for p in pts)
        near, _ = paged("storeListInRadius", radius=RADIUS, cx=f"{lon:.6f}", cy=f"{lat:.6f}")
        poi, counts, food, biz = [], Counter(), 0, 0
        for i in near:
            d = dist_m(lat, lon, float(i["lat"]), float(i["lon"]))
            if d > RADIUS:
                continue
            biz += 1
            if i.get("indsLclsNm") == "음식":
                food += 1
            g = group_of(i.get("indsSclsNm") or "")
            nm = (i.get("bizesNm") or "") + " " + (i.get("brchNm") or "")
            if not g or any(w in nm for w in OWN) or any(w in nm for w in NOISE):
                continue
            counts[(g, "r500" if d <= 500 else "r1000")] += 1
            poi.append({
                "name": (i.get("bizesNm") or "") + (f" {i['brchNm']}" if i.get("brchNm") else ""),
                "group": g,
                "kind": i.get("indsSclsNm"),
                "chain": any(w.lower() in nm.lower() for w in CHAIN),
                "lat": round(float(i["lat"]), 6),
                "lon": round(float(i["lon"]), 6),
                "dist": round(d),
            })
        out.append({
            "code": code,
            "dong": dong,
            "adongCd": adong,
            "lat": round(lat, 6),
            "lon": round(lon, 6),
            "exact": bool(fixed),
            "bizInDong": len(inside),
            "biz1km": biz,
            "food1km": food,
            "competitors": {g: {"r500": counts[(g, "r500")], "r1000": counts[(g, "r500")] + counts[(g, "r1000")]} for g in GROUPS},
            "poi": sorted(poi, key=lambda x: x["dist"]),
        })
        print(f"  {code} {dong}: 동 안 {len(inside)}곳, 반경 1km {biz}곳, 경쟁 {len(poi)}곳")
    return out, stdr


# ---------------------------------------------------------------- 2) SGIS 인구·가구
SGIS = "https://sgisapi.kostat.go.kr/OpenAPI3"


def sgis(path: str, **p) -> dict:
    with urllib.request.urlopen(f"{SGIS}/{path}?{urllib.parse.urlencode(p)}", timeout=30) as r:
        d = json.loads(r.read())
    if d.get("errCd") not in (0, "0"):
        raise RuntimeError(f"SGIS {path}: {d.get('errMsg')}")
    return d


def sgis_num(v) -> float | None:
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def population() -> dict[str, dict]:
    ck, cs = api_key("SGIS_SERVICE_ID"), api_key("SGIS_SECRET_KEY")
    if not ck or not cs:
        raise NotRegistered("SGIS")
    tok = sgis("auth/authentication.json", consumer_key=ck, consumer_secret=cs)["result"]["accessToken"]
    this_year = datetime.now(timezone(timedelta(hours=9))).year
    out: dict[str, dict] = {}
    for code, cd in SGIS_CD.items():
        for yr in range(this_year - 1, this_year - 5, -1):
            try:
                m = sgis("stats/population.json", accessToken=tok, year=yr, adm_cd=cd)["result"][0]
            except RuntimeError:
                continue
            if sgis_num(m.get("tot_ppltn")) is None:
                continue
            # 연령: 22 = 0~14세, 23 = 15~64세, 24 = 65세 이상 (세 값의 합 = 총인구로 검증)
            age = {}
            for k, at in (("kids", 22), ("working", 23), ("elderly", 24)):
                r = sgis("stats/searchpopulation.json", accessToken=tok, year=yr, adm_cd=cd, low_search=0, age_type=at)["result"]
                age[k] = sgis_num(r[0].get("population")) if r else None
            # 세대구성: 01 1세대, 02 2세대, 03 3세대 이상, A0 1인 가구, B0 비친족 가구
            r = sgis("stats/household.json", accessToken=tok, year=yr, adm_cd=cd, household_type="A0")["result"]
            one = sgis_num(r[0].get("household_cnt")) if r else None
            tot = sgis_num(m["tot_ppltn"])
            if all(age.values()) and abs(sum(age.values()) - tot) > tot * 0.01:
                print(f"  ! {code} 연령 합계가 총인구와 다릅니다 ({sum(age.values())} vs {tot})")
            out[code] = {
                "year": yr,
                "total": tot,
                "avgAge": sgis_num(m.get("avg_age")),
                **age,
                "households": sgis_num(m.get("tot_family")),
                "onePerson": one,
                "avgFamily": sgis_num(m.get("avg_fmember_cnt")),
                "agedIndex": sgis_num(m.get("aged_child_idx")),
                "employees": sgis_num(m.get("employee_cnt")),
            }
            break
    return out


# ---------------------------------------------------------------- 3) 아파트 실거래가
APT = "https://apis.data.go.kr/1613000/RTMSDataSvcAptTradeDev/getRTMSDataSvcAptTradeDev"


def apt_prices() -> dict:
    today = datetime.now(timezone(timedelta(hours=9))).date()
    deals: dict[str, list[dict]] = {}
    months = []
    for back in range(1, 13):
        y, m = today.year, today.month - back
        while m <= 0:
            y, m = y - 1, m + 12
        months.append(f"{y}{m:02d}")
    for lawd in sorted({s[4] for s in STORES}):
        deals[lawd] = []
        for ym in months:
            page = 1
            while True:
                d = call(APT, {"LAWD_CD": lawd, "DEAL_YMD": ym, "numOfRows": 1000, "pageNo": page, "_type": "json"})
                body = (d.get("response") or {}).get("body") or {}
                items = (body.get("items") or {}).get("item") or []
                if isinstance(items, dict):
                    items = [items]
                deals[lawd] += items
                if page * 1000 >= int(body.get("totalCount") or 0):
                    break
                page += 1
    res = {}
    for code, _, _, ld, lawd, _ in STORES:
        sel = [x for x in deals[lawd] if ld in str(x.get("umdNm", "")) and str(x.get("cdealType") or "").strip() != "O"]
        per = []
        for x in sel:
            amt = float(str(x.get("dealAmount", "0")).replace(",", "")) * 10000  # 만원 → 원
            ar = float(x.get("excluUseAr") or 0)
            if ar > 0:
                per.append(amt / ar)
        res[code] = {
            "deals": len(per),
            "medianPerM2": round(st.median(per)) if per else None,
            "medianPrice84": round(st.median(per) * 84) if per else None,
        }
    return {"from": min(months), "to": max(months), "stores": res}


def main() -> None:
    if not KEY:
        sys.exit("공공데이터포털 인증키가 없습니다 (설정 > API 설정 또는 .env ASOS_API_KEY).")
    prev = json.loads(OUT.read_text()) if OUT.exists() else {}
    status: dict[str, str] = {}

    print("1) 상가정보")
    stores, stdr = area_stores()
    status["stores"] = f"소상공인시장진흥공단 상가(상권)정보 {stdr or ''}".strip()

    print("2) SGIS 인구·가구")
    pops: dict[str, dict] = {}
    try:
        pops = population()
        for c, v in pops.items():
            print(f"  {c}: {v['year']}년 인구 {v['total']:,.0f} · 평균 {v['avgAge']}세 · 65+ {v['elderly']:,.0f} · 1인 가구 {v['onePerson']}")
        status["population"] = f"SGIS 총조사 {min(v['year'] for v in pops.values())}" if pops else "error"
    except NotRegistered:
        print("  → SGIS 키가 없습니다 (설정 > API 설정). 이전 값 유지")
        status["population"] = "not_registered"
    except Exception as e:  # noqa: BLE001
        print(f"  → 실패: {e}")
        status["population"] = "error"

    print("3) 아파트 실거래가")
    apt = None
    try:
        apt = apt_prices()
        for c, v in apt["stores"].items():
            print(f"  {c}: {v['deals']}건, ㎡당 중앙값 {v['medianPerM2']}")
        status["apt"] = "ok"
    except NotRegistered:
        print("  → 활용신청이 안 되어 있습니다 (국토교통부_아파트 매매 실거래가 자료). 이전 값 유지")
        status["apt"] = "not_registered"
    except Exception as e:  # noqa: BLE001
        print(f"  → 실패: {e}")
        status["apt"] = "error"

    prev_stores = {s["code"]: s for s in prev.get("stores", [])}
    for s in stores:
        p = prev_stores.get(s["code"], {})
        s["population"] = pops.get(s["code"]) or p.get("population")
        s["apt"] = (apt["stores"][s["code"]] if apt else None) or p.get("apt")
    data = {
        "generatedAt": date.today().isoformat(),
        "radius": RADIUS,
        "status": status,
        "aptPeriod": {"from": apt["from"], "to": apt["to"]} if apt else prev.get("aptPeriod"),
        "stores": stores,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(data, ensure_ascii=False, indent=1))
    print(f"→ {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
