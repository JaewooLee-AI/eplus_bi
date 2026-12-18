"""대분류 수요예측 (지점 × 대분류 × 날짜) → Supabase demand_forecast / forecast_accuracy.

    python3 scripts/run_forecast.py            # 학습 → 백테스트 → 예측 → DB 반영
    python3 scripts/run_forecast.py --dry      # DB 반영 없이 결과만 출력

모델: 지점·대분류마다 log(순매출) 선형회귀(약한 릿지)
  - 달력: 요일, 연중 계절(푸리에 3차), 추세, 공휴일, 설·추석 전후, 급여일(10~12·25~26일), 김장철, 행사
  - 날씨: 강수 구간(약한 비 / 5~30mm / 30mm 이상), 눈, 한파(최고 0℃ 이하), 더위(30℃+), 폭염(33℃+)
예측일 날씨: 실제 관측(weather_daily) → 단기예보 → 중기예보(강수확률로 비/안 비 가중 평균)
            → 그 이후는 평년(과거 같은 시기 평균 기온·비 올 확률)
범위: 학습 잔차의 표준편차로 80% 구간.
백테스트: 마지막 91일을 떼어 두고 그 전 데이터로 학습해 실제 날씨로 예측한 MAPE를
          "최근 4주 같은 요일 평균"(점장들이 흔히 쓰는 방식)과 비교. 실제 예보 오차는 반영되지 않으므로
          실제 정확도는 이보다 조금 낮을 수 있음.
"""
from __future__ import annotations

import argparse
import math
import sys
from collections import defaultdict
from datetime import date, timedelta
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from rest import call, get_all  # noqa: E402

MODEL = "ridge-log-v1"
STATION = 108
Z80 = 1.2816
WET_MM = 10.0                     # 비 올 확률로 가중할 때 "비 오는 날" 가정 강수량
BACKTEST_DAYS = 91
MAX_HORIZON = 14
KEEP_RUNS = 14


def d(s: str) -> date:
    return date.fromisoformat(str(s)[:10])


# ------------------------------------------------------------------ 데이터
def load():
    cats = [r["code"] for r in get_all("pos_categories?select=code&order=sort_order")]
    sales = defaultdict(dict)          # (store, cat) -> {date: net}
    for r in get_all("pos_daily_category?select=store_code,sales_date,category_code,net_sales&order=sales_date"):
        sales[(r["store_code"], r["category_code"])][d(r["sales_date"])] = float(r["net_sales"])
    hol = get_all("holidays?select=holiday_date,name,is_store_closed")
    promos = get_all("promotions?select=store_code,start_date,end_date")
    wx = {d(r["obs_date"]): r for r in get_all(
        f"weather_daily?select=obs_date,temp_max,precip_mm,snow_cm&station_id=eq.{STATION}&order=obs_date")}
    try:
        fc = {d(r["fcst_date"]): r for r in get_all("weather_forecast?select=*&order=fcst_date")}
    except SystemExit:
        fc = {}
    return cats, sales, hol, promos, wx, fc


class Calendar:
    def __init__(self, hol, promos):
        self.holiday = {d(h["holiday_date"]) for h in hol if not h["is_store_closed"]}
        self.major = sorted(d(h["holiday_date"]) for h in hol if h["is_store_closed"])
        self.promo = defaultdict(set)
        for p in promos:
            x, e = d(p["start_date"]), d(p["end_date"])
            while x <= e:
                self.promo[p["store_code"]].add(x)
                x += timedelta(days=1)

    def major_off(self, x: date):
        for m in self.major:
            off = (x - m).days
            if -7 <= off <= 3:
                return off
        return None


T0 = date(2025, 1, 1)
FEATURES = [
    "wd1", "wd2", "wd3", "wd4", "wd5", "wd6", "s1", "c1", "s2", "c2", "s3", "c3", "trend",
    "holiday", "pre7", "pre3", "post3", "payday", "kimjang", "promo",
    "rain_light", "rain", "rain_heavy", "snow", "cold", "hot", "heat",
]


def row(x: date, store: str, cal: Calendar, w: dict) -> list[float]:
    doy = x.timetuple().tm_yday
    f = [1.0 if x.weekday() == k else 0.0 for k in range(1, 7)]
    for k in (1, 2, 3):
        f += [math.sin(2 * math.pi * k * doy / 365.25), math.cos(2 * math.pi * k * doy / 365.25)]
    off = cal.major_off(x)
    rain, snow, tmax = w["rain"], w["snow"], w["tmax"]
    f += [
        (x - T0).days / 365.0,
        1.0 if x in cal.holiday else 0.0,
        1.0 if off is not None and -7 <= off <= -4 else 0.0,
        1.0 if off is not None and -3 <= off <= -1 else 0.0,
        1.0 if off is not None and 1 <= off <= 3 else 0.0,
        1.0 if (10 <= x.day <= 12 or 25 <= x.day <= 26) else 0.0,
        1.0 if (11, 10) <= (x.month, x.day) <= (12, 5) else 0.0,
        1.0 if x in cal.promo[store] else 0.0,
        1.0 if 0.1 <= rain < 5 else 0.0,
        1.0 if 5 <= rain < 30 else 0.0,
        1.0 if rain >= 30 else 0.0,
        1.0 if snow >= 1 else 0.0,
        1.0 if tmax <= 0 else 0.0,
        1.0 if tmax >= 30 else 0.0,
        1.0 if tmax >= 33 else 0.0,
    ]
    return f


def actual_w(r) -> dict:
    return dict(rain=float(r["precip_mm"] or 0), snow=float(r["snow_cm"] or 0), tmax=float(r["temp_max"]))


def fit(X: np.ndarray, y: np.ndarray, lam: float = 1.0):
    Xb = np.hstack([np.ones((len(X), 1)), X])
    P = lam * np.eye(Xb.shape[1])
    P[0, 0] = 0
    beta = np.linalg.solve(Xb.T @ Xb + P, Xb.T @ y)
    resid = y - Xb @ beta
    return beta, float(np.std(resid, ddof=Xb.shape[1] if len(y) > Xb.shape[1] else 0))


def predict(beta, X):
    return np.hstack([np.ones((len(X), 1)), X]) @ beta


def baseline(series: dict[date, float], target: date, until: date) -> float | None:
    """target 과 같은 요일, until 이전(포함) 최근 4주 평균"""
    vals, k = [], 1
    while len(vals) < 4 and k <= 10:
        x = target - timedelta(days=7 * k)
        if x <= until and x in series:
            vals.append(series[x])
        k += 1
    return sum(vals) / len(vals) if vals else None


def climatology(wx: dict, x: date) -> dict:
    """과거 같은 시기(±7일) 평균 최고기온, 비(5mm+) 올 확률, 눈 올 확률"""
    pool = [r for dd, r in wx.items() if abs(((dd.replace(year=2000) - x.replace(year=2000)).days + 183) % 366 - 183) <= 7]
    if not pool:
        return dict(tmax=10.0, p_rain=0.2, p_snow=0.0)
    return dict(
        tmax=float(np.mean([float(r["temp_max"]) for r in pool])),
        p_rain=float(np.mean([float(r["precip_mm"] or 0) >= 5 for r in pool])),
        p_snow=float(np.mean([float(r["snow_cm"] or 0) >= 1 for r in pool])),
    )


def scenarios(x: date, wx: dict, fc: dict) -> tuple[str, list[tuple[float, dict]]]:
    """예측일 날씨 → (출처, [(가중치, 날씨)])"""
    if x in wx:
        return "actual", [(1.0, actual_w(wx[x]))]
    if x in fc:
        f = fc[x]
        tmax = float(f["temp_max"])
        if f["source"] == "short":
            return "short", [(1.0, dict(rain=float(f["precip_mm"] or 0), snow=float(f["snow_cm"] or 0), tmax=tmax))]
        p = (f["rain_prob"] or 0) / 100.0
        snowy = "눈" in (f["sky"] or "") and tmax <= 3
        wet = dict(rain=0.0 if snowy else WET_MM, snow=3.0 if snowy else 0.0, tmax=tmax)
        return "mid", [(1 - p, dict(rain=0.0, snow=0.0, tmax=tmax)), (p, wet)]
    c = climatology(wx, x)
    p_wet = min(1.0, c["p_rain"] + c["p_snow"])
    return "normal", [
        (1 - p_wet, dict(rain=0.0, snow=0.0, tmax=c["tmax"])),
        (c["p_rain"], dict(rain=WET_MM, snow=0.0, tmax=c["tmax"])),
        (c["p_snow"], dict(rain=0.0, snow=3.0, tmax=c["tmax"])),
    ]


# ------------------------------------------------------------------ 메인
def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry", action="store_true")
    a = ap.parse_args()

    cats, sales, hol, promos, wx, fc = load()
    cal = Calendar(hol, promos)
    stores = sorted({s for s, _ in sales})
    as_of = max(max(v) for v in sales.values())
    split = as_of - timedelta(days=BACKTEST_DAYS - 1)
    last_fc = max(fc) if fc else as_of
    horizon_to = min(as_of + timedelta(days=MAX_HORIZON), max(last_fc, as_of + timedelta(days=7)))
    horizon = [as_of + timedelta(days=k) for k in range(1, (horizon_to - as_of).days + 1)]
    print(f"매출 마지막일 {as_of} · 백테스트 {split}~{as_of} · 예측 {horizon[0]}~{horizon[-1]} ({len(horizon)}일)")

    def design(store, dates):
        return np.array([row(x, store, cal, actual_w(wx[x])) for x in dates])

    preds, acc = [], []
    for s in stores:
        tot_true, tot_model, tot_base = defaultdict(float), defaultdict(float), defaultdict(float)
        for c in cats:
            ser = sales.get((s, c), {})
            days = sorted(x for x in ser if x in wx and ser[x] > 0)
            if len(days) < 120:
                continue
            # --- 백테스트
            tr = [x for x in days if x < split]
            te = [x for x in days if x >= split]
            beta, _ = fit(design(s, tr), np.log([ser[x] for x in tr]))
            pm = np.exp(predict(beta, design(s, te)))
            ape_m, ape_b = [], []
            for x, p in zip(te, pm):
                b = baseline(ser, x, x - timedelta(days=1))
                if b is None:
                    continue
                ape_m.append(abs(p - ser[x]) / ser[x])
                ape_b.append(abs(b - ser[x]) / ser[x])
                tot_true[x] += ser[x]
                tot_model[x] += p
                tot_base[x] += b
            acc.append(dict(store_code=s, category_code=c, test_from=str(split), test_to=str(as_of), n_days=len(ape_m),
                            mape_model=round(float(np.mean(ape_m)), 4), mape_base=round(float(np.mean(ape_b)), 4)))
            # --- 전체 학습 후 예측
            beta, sd = fit(design(s, days), np.log([ser[x] for x in days]))
            for x in horizon:
                src, sc = scenarios(x, wx, fc)
                mu = [float(predict(beta, np.array([row(x, s, cal, w)]))[0]) for _, w in sc]
                wts = [wt for wt, _ in sc]
                mid = sum(wt * math.exp(m) for wt, m in zip(wts, mu))
                lo = sum(wt * math.exp(m - Z80 * sd) for wt, m in zip(wts, mu))
                hi = sum(wt * math.exp(m + Z80 * sd) for wt, m in zip(wts, mu))
                b = baseline(ser, x, as_of)
                preds.append(dict(store_code=s, category_code=c, target_date=str(x), pred=int(round(mid, -3)),
                                  lo=int(round(lo, -3)), hi=int(round(hi, -3)),
                                  baseline=None if b is None else int(round(b, -3)), weather_src=src))
        xs = [x for x in tot_true if tot_true[x] > 0]
        acc.append(dict(store_code=s, category_code="TOTAL", test_from=str(split), test_to=str(as_of), n_days=len(xs),
                        mape_model=round(float(np.mean([abs(tot_model[x] - tot_true[x]) / tot_true[x] for x in xs])), 4),
                        mape_base=round(float(np.mean([abs(tot_base[x] - tot_true[x]) / tot_true[x] for x in xs])), 4)))

    for r in acc:
        if r["category_code"] == "TOTAL":
            print(f"  {r['store_code']} 합계  MAPE 모델 {r['mape_model']:.1%} · 기준(최근 4주 같은 요일) {r['mape_base']:.1%}")
    by_src = defaultdict(int)
    for p in preds:
        by_src[p["weather_src"]] += 1
    print(f"  예측 {len(preds)}건 · 날씨 출처 {dict(by_src)}")

    if a.dry:
        return
    call("POST", "forecast_runs", dict(
        data_until=str(as_of), horizon_from=str(horizon[0]), horizon_to=str(horizon[-1]), model=MODEL,
        note=f"weather_forecast {len(fc)}일"))
    run_id = call("GET", "forecast_runs?select=id&order=id.desc&limit=1")[0]["id"]
    try:
        for i in range(0, len(preds), 500):
            call("POST", "demand_forecast", [dict(p, run_id=run_id) for p in preds[i:i + 500]])
        call("POST", "forecast_accuracy", [dict(r, run_id=run_id) for r in acc])
    except SystemExit:
        call("DELETE", f"forecast_runs?id=eq.{run_id}")     # 반쯤 들어간 실행은 지움 (화면은 이전 실행 유지)
        raise
    old = call("GET", f"forecast_runs?select=id&order=id.desc&offset={KEEP_RUNS}")
    if old:
        call("DELETE", "forecast_runs?id=in.(" + ",".join(str(r["id"]) for r in old) + ")")
    print(f"DB 반영: run {run_id}")


if __name__ == "__main__":
    main()
