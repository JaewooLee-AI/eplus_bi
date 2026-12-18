"""E플러스마트 BI 가상 데이터 생성기.

사용법:
    python3 generator/generate.py            # data/demo/*.csv 생성
    python3 generator/generate.py --out DIR

모든 데이터는 가상이며, 같은 SEED 로 실행하면 항상 같은 결과가 나온다.
"""
from __future__ import annotations

import argparse
import math
from collections import defaultdict
from datetime import date, datetime, time, timedelta
from pathlib import Path

import numpy as np
import pandas as pd

from calendar_kr import (
    HOLIDAYS, MAJOR_HOLIDAYS, STORE_CLOSED, add_business_days, is_business_day,
    major_holiday_offset, month_end, next_business_day, prev_business_day, safe_day,
)
from masters import *  # noqa: F403

rng = np.random.default_rng(SEED)
SIM_START = date(2024, 11, 1)   # 기간 초 결제(12월 매입분 등)를 만들기 위한 내부 시뮬레이션 시작일
STORE_CODES = ["PN", "HP", "TG"]
SHORT = {s: STORE_PARAMS[s]["short"] for s in STORE_CODES}


def days(a: date, b: date):
    d = a
    while d <= b:
        yield d
        d += timedelta(days=1)


SIM_DAYS = list(days(SIM_START, END))


def lognorm(sd: float) -> float:
    return float(math.exp(rng.normal(0, sd) - sd * sd / 2))


def at(d: date, h0: int, h1: int) -> datetime:
    """d 의 h0시~h1시 사이 임의 시각."""
    mins = int(rng.integers(h0 * 60, h1 * 60))
    return datetime.combine(d, time(mins // 60, mins % 60, int(rng.integers(0, 60))))


# =====================================================================
# 1. 일별 변동 요인 — 날씨는 실제 기상청 ASOS 관측값(서울 108)을 사용
#    (data/demo/weather_daily.csv, scripts/fetch_weather.py 로 수집)
#    아래 가상 날씨 생성은 난수 순서를 예전과 같게 유지하려고 그대로 호출한 뒤 실제 값으로 덮어쓴다.
# =====================================================================
RAIN_P = [0.15, 0.17, 0.22, 0.25, 0.28, 0.35, 0.55, 0.45, 0.30, 0.20, 0.25, 0.18]
PM_BAD_P = [0.20, 0.25, 0.35, 0.30, 0.20, 0.08, 0.03, 0.03, 0.05, 0.10, 0.18, 0.22]


def gen_weather() -> dict[date, dict]:
    out, noise = {}, 0.0
    for d in SIM_DAYS:
        doy = d.timetuple().tm_yday
        base = 12.3 + 14.5 * math.sin(2 * math.pi * (doy - 110) / 365)
        noise = 0.7 * noise + rng.normal(0, 1.8)
        avg = base + noise
        spread = rng.uniform(3.5, 6.5)
        m = d.month - 1
        precip = 0.0
        if rng.random() < RAIN_P[m]:
            precip = max(0.5, float(rng.gamma(0.8, 22 if m in (6, 7) else 8)))
        r = rng.random()
        pm = "매우나쁨" if r < PM_BAD_P[m] * 0.2 else "나쁨" if r < PM_BAD_P[m] else "보통" if r < 0.75 else "좋음"
        if precip > 3 and pm in ("나쁨", "매우나쁨"):
            pm = "보통"
        out[d] = dict(obs_date=d, region=REGION, temp_avg=round(avg, 1), temp_max=round(avg + spread, 1),
                      temp_min=round(avg - spread, 1), precip_mm=round(precip, 1), pm10_grade=pm, snow_cm=0.0)
    return apply_real_weather(out)


REAL_WEATHER = Path(__file__).resolve().parent.parent / "data" / "demo" / "weather_daily.csv"


def apply_real_weather(out: dict[date, dict]) -> dict[date, dict]:
    """가상 날씨를 실제 기상청 관측값으로 교체. 파일이 없거나 빠진 날은 가상 값 유지."""
    if not REAL_WEATHER.exists():
        print(f"  [주의] {REAL_WEATHER.name} 없음 → 가상 날씨 사용 (scripts/fetch_weather.py 실행 필요)")
        return out
    real = pd.read_csv(REAL_WEATHER, dtype={"obs_date": str})
    real = real[real.station_id == WEATHER_STATION]
    hit = 0
    for r in real.itertuples():
        d = date.fromisoformat(r.obs_date)
        if d in out:
            out[d].update(temp_avg=float(r.temp_avg), temp_max=float(r.temp_max), temp_min=float(r.temp_min),
                          precip_mm=float(r.precip_mm),
                          snow_cm=0.0 if pd.isna(r.snow_cm) else float(r.snow_cm))
            hit += 1
    missing = len(out) - hit
    print(f"  실제 날씨 적용 {hit}일" + (f" (빠진 {missing}일은 가상 값)" if missing else ""))
    return out


# =====================================================================
# 2. 행사(전단)
# =====================================================================
def gen_promotions() -> tuple[list[dict], dict[tuple[str, date], float]]:
    rows, lookup, pid = [], {}, 1
    first_thu = {"PN": date(2024, 11, 7), "HP": date(2024, 11, 14), "TG": date(2024, 11, 7)}
    flyer = {"PN": 1_200_000, "HP": 900_000, "TG": 700_000}
    for s in STORE_CODES:
        # 명절 기획전 (D-10 ~ D-1)
        for h in MAJOR_HOLIDAYS:
            st, en = h - timedelta(days=10), h - timedelta(days=1)
            name = ("설" if h.month <= 2 else "추석") + f" 명절 기획전 {h.year}"
            rows.append(dict(id=pid, store_code=s, name=name, start_date=st, end_date=en,
                             discount_rate=0.100, flyer_cost=int(flyer[s] * 1.6)))
            pid += 1
            for d in days(st, en):
                lookup[(s, d)] = 0.10
        # 격주 주말 특가 (목~일)
        d = first_thu[s]
        while d <= END:
            en = d + timedelta(days=3)
            if all((s, x) not in lookup for x in days(d - timedelta(days=2), en + timedelta(days=2))):
                rows.append(dict(id=pid, store_code=s, name=f"주말 특가 {d:%m/%d}", start_date=d, end_date=en,
                                 discount_rate=0.080, flyer_cost=flyer[s]))
                pid += 1
                for x in days(d, en):
                    lookup[(s, x)] = 0.08
            d += timedelta(days=14)
    return rows, lookup


# =====================================================================
# 3. POS 매출
# =====================================================================
WEEKDAY = [0.92, 0.88, 0.90, 0.95, 1.08, 1.25, 1.15]
SEASON = [1.00, 0.97, 0.95, 0.97, 1.02, 0.98, 1.03, 1.05, 1.00, 0.98, 1.02, 1.05]
HOL_MULT = {-7: 1.18, -6: 1.20, -5: 1.22, -4: 1.28, -3: 1.55, -2: 1.85, -1: 1.65, 0: 0.0, 1: 0.55, 2: 0.80, 3: 0.90}


def category_shares(s: str, d: date, w: dict) -> dict[str, float]:
    sh = dict(CAT_SHARE)
    md = (d.month, d.day)
    if (6, 15) <= md <= (8, 31):
        sh["produce"] += 0.03
        sh["grocery"] += 0.01
    if w["temp_max"] >= 30:                 # 폭염: 음료·수박
        sh["grocery"] += 0.02
        sh["produce"] += 0.01
    if w["precip_mm"] >= 5:                 # 비: 반찬·즉석 ↑, 농산 ↓
        sh["deli"] += 0.015
        sh["produce"] -= 0.01
    if w["temp_max"] <= 0:                  # 한파: 국거리·전골 재료
        sh["meat"] += 0.015
        sh["seafood"] += 0.005
        sh["produce"] -= 0.01
    if (11, 10) <= md <= (12, 5):           # 김장철
        sh["produce"] += 0.06
    off = major_holiday_offset(d)
    if off is not None and off < 0:         # 명절 제수·선물
        sh["meat"] += 0.05
        sh["seafood"] += 0.02
        sh["produce"] += 0.02
    if s == "PN":
        sh["deli"] += 0.02
    if s == "TG":
        sh["grocery"] += 0.03
        sh["deli"] -= 0.02
    sh = {k: v * lognorm(0.05) for k, v in sh.items()}
    tot = sum(sh.values())
    return {k: v / tot for k, v in sh.items()}


def gen_pos(weather, promo):
    pay_rows, cat_rows = [], []
    for s in STORE_CODES:
        p = STORE_PARAMS[s]
        for d in SIM_DAYS:
            if d in STORE_CLOSED:
                continue
            w = weather[d]
            mult = WEEKDAY[d.weekday()] * SEASON[d.month - 1]
            off = major_holiday_offset(d)
            if off is not None:
                mult *= HOL_MULT[off]
            elif d in HOLIDAYS:
                mult *= 1.10
            if w["precip_mm"] >= 30:
                mult *= 0.85
            elif w["precip_mm"] >= 5:
                mult *= 0.93
            if w["temp_avg"] >= 28 or w["temp_avg"] <= -8:
                mult *= 0.95
            if w["snow_cm"] >= 3:                              # 눈 쌓인 날
                mult *= 0.90
            if 10 <= d.day <= 12 or 25 <= d.day <= 26:
                mult *= 1.03                                   # 급여일 효과
            disc = promo.get((s, d))
            if disc:
                mult *= 1.08
            years = (d - date(2025, 1, 1)).days / 365
            total = int(round(p["base"] * mult * (1 + p["growth"]) ** years * lognorm(0.06), -1))

            # 결제수단
            cash_r = p["cash"] * lognorm(0.10)
            dlv_r = 0.05 * lognorm(0.12) * (1.6 if w["precip_mm"] >= 5 else 1.0) * \
                (1.3 if (w["temp_max"] >= 31 or w["temp_min"] <= -10) else 1.0)
            loc_r = 0.07 * lognorm(0.10)
            cash = int(round(total * cash_r, -1))
            dlv = int(round(total * dlv_r, -1))
            loc = int(round(total * loc_r, -1))
            card = total - cash - dlv - loc
            ticket = p["ticket"] * lognorm(0.04) * (0.95 if disc else 1.0)
            pay_rows.append(dict(store_code=s, sales_date=d, customer_count=max(1, round(total / ticket)),
                                 total_sales=total, card_sales=card, cash_sales=cash,
                                 local_currency_sales=loc, delivery_sales=dlv))

            # 대분류
            shares = category_shares(s, d, w)
            keys = list(shares)
            nets = [int(round(total * shares[k], -1)) for k in keys]
            nets[keys.index("grocery")] += total - sum(nets)
            base_disc = 0.035 * lognorm(0.15)
            for k, net in zip(keys, nets):
                dr = (disc * 0.9 if disc else base_disc) * lognorm(0.10)
                gross = int(round(net / (1 - dr), -1))
                cat_rows.append(dict(store_code=s, sales_date=d, category_code=k,
                                     gross_sales=gross, discount_amount=gross - net, net_sales=net))
    return pd.DataFrame(pay_rows), pd.DataFrame(cat_rows)


# =====================================================================
# 4. 이벤트 버킷 (통장 거래)
# =====================================================================
class Ledger:
    def __init__(self):
        self.events: list[dict] = []
        self.tg = 0

    def add(self, acc, dt, amount, desc, cp, cat, memo=None, vendor=None, anomaly=None, group=None):
        assert amount != 0
        self.events.append(dict(account_id=acc, tx_datetime=dt, amount=int(amount), description=desc,
                                counterparty=cp, memo=memo, true_category=cat, true_vendor_id=vendor,
                                true_transfer_group=group, anomaly_id=anomaly))

    def transfer(self, src, dst, dt, amount, src_cp, dst_cp, memo=None):
        self.tg += 1
        self.add(src, dt, -amount, "전자금융", src_cp, "internal", memo, group=self.tg)
        self.add(dst, dt, amount, "전자금융", dst_cp, "internal", memo, group=self.tg)


L = Ledger()


# =====================================================================
# 5. 카드 승인·정산
# =====================================================================
CARD_LAG = {c[0]: c[3] for c in CARD_COMPANIES}
CARD_SHARE = {c[0]: c[4] for c in CARD_COMPANIES}
CARD_LABEL = {c[0]: c[2] for c in CARD_COMPANIES}


def contract_rate(s, co):
    return (FEE_PREFERRED if s == "TG" else FEE_GENERAL)[co]


def gen_cards(pay: pd.DataFrame):
    appr, sett = [], []
    for r in pay.itertuples():
        s, d, card = r.store_code, r.sales_date, r.card_sales
        sh = {k: v * lognorm(0.06) for k, v in CARD_SHARE.items()}
        tot = sum(sh.values())
        cos = list(sh)
        amts = [int(round(card * sh[c] / tot, -1)) for c in cos]
        amts[0] += card - sum(amts)
        for co, amt in zip(cos, amts):
            cancel = int(round(amt * rng.uniform(0.002, 0.007), -1))
            cnt = max(1, round(amt / (STORE_PARAMS[s]["ticket"] * 1.05 * lognorm(0.05))))
            appr.append(dict(store_code=s, approval_date=d, card_company=co, approval_count=cnt,
                             approval_amount=amt + cancel, cancel_amount=cancel))
            # 이상: 호평점 삼성카드 2026-09-14 승인분 입금 누락
            if s == "HP" and co == "SS" and d == date(2026, 9, 14):
                continue
            rate = contract_rate(s, co)
            if s == "TG" and co == "HD" and d >= date(2026, 6, 1):
                rate = 0.0175                                  # 이상: 계약보다 0.3%p 높은 수수료
            dep = add_business_days(d, CARD_LAG[co])
            fee = int(round(amt * rate))
            sett.append(dict(store_code=s, card_company=co, approval_date=d, deposit_date=dep,
                             sales_amount=amt, fee_amount=fee, deposit_amount=amt - fee))
    appr, sett = pd.DataFrame(appr), pd.DataFrame(sett)
    sett = sett[sett.deposit_date <= END]
    # 통장 입금: 지점·카드사·입금일 단위 합산
    for (s, co, dep), g in sett.groupby(["store_code", "card_company", "deposit_date"]):
        if dep < START:
            continue
        anomaly = 2 if (s == "TG" and co == "HD" and dep >= date(2026, 6, 1)) else None
        L.add(SALES_ACC[s], at(dep, 5, 9), g.deposit_amount.sum(), "카드입금", CARD_LABEL[co], "sales_card",
              anomaly=anomaly)
    return appr, sett


# =====================================================================
# 6. 현금·지역화폐·배달앱 입금
# =====================================================================
def gen_other_receipts(pay: pd.DataFrame):
    by = {(r.store_code, r.sales_date): r for r in pay.itertuples()}
    for s in STORE_CODES:
        cash_acc = loc_acc = 0
        for d in SIM_DAYS:
            if is_business_day(d) and d >= START:
                # 현금: 전일까지 누적 시재를 만원 단위로 입금
                dep = (cash_acc // 10_000) * 10_000
                anomaly = None
                if s == "TG" and date(2026, 8, 3) <= d <= date(2026, 8, 23):
                    dep = (int(dep * rng.uniform(0.82, 0.88)) // 10_000) * 10_000   # 이상: 시재 부족
                    cash_acc = dep
                    anomaly = 3
                if dep > 0:
                    L.add(SALES_ACC[s], at(d, 10, 12), dep, "무통장입금", "시재입금", "sales_cash", anomaly=anomaly)
                    cash_acc -= dep
                if loc_acc > 0:
                    L.add(SALES_ACC[s], at(d, 9, 11), loc_acc, "타행입금", "경기지역화폐", "sales_local")
                    loc_acc = 0
            r = by.get((s, d))
            if r is not None:
                cash_acc += r.cash_sales
                loc_acc += r.local_currency_sales
        # 배달앱: 월~일 주간 정산 (배민 70%: 다음 수, 쿠팡이츠 30%: 다음 목)
        wk = SIM_START - timedelta(days=SIM_START.weekday())
        while wk <= END:
            tot = sum(by[(s, x)].delivery_sales for x in days(wk, wk + timedelta(days=6)) if (s, x) in by)
            for app, share, ratio, wd in (("우아한형제들", 0.7, 0.885, 2), ("쿠팡이츠", 0.3, 0.875, 3)):
                due = next_business_day(wk + timedelta(days=7 + wd))
                anomaly = None
                if s == "PN" and app == "우아한형제들" and wk == date(2026, 10, 5):
                    due, anomaly = date(2026, 10, 28), 4             # 이상: 정산 2주 지연
                amt = int(round(tot * share * ratio, -1))
                if START <= due <= END and amt > 0:
                    L.add(SALES_ACC[s], at(due, 9, 14), amt, "타행입금", app, "sales_delivery", anomaly=anomaly)
            wk += timedelta(days=7)


# =====================================================================
# 7. 매입 (세금계산서·계산서) 및 대금 지급
# =====================================================================
VENDOR = {v[0]: v for v in VENDORS}


def gen_purchases(cat_df: pd.DataFrame):
    need = defaultdict(float)   # (store, cat, date) -> 원가 필요액
    for r in cat_df.itertuples():
        ratio = COST_RATIO[r.category_code] + STORE_PARAMS[r.store_code]["cost_adj"]
        need[(r.store_code, r.category_code, r.sales_date)] = r.net_sales * ratio * lognorm(0.04)

    invoices, seq = [], 0
    for s in STORE_CODES:
        for cat in CAT_SHARE:
            vs = [v for v in VENDORS if v[4] == cat and s in v[9]]
            wsum = sum(VENDOR_WEIGHT.get(v[0], 1.0) for v in vs)
            for v in vs:
                w = VENDOR_WEIGHT.get(v[0], 1.0) / wsum
                deliv = [d for d in SIM_DAYS if d.weekday() in v[8] and d not in STORE_CLOSED]
                for i, d in enumerate(deliv):
                    nxt = deliv[i + 1] if i + 1 < len(deliv) else END + timedelta(days=1)
                    total = sum(need.get((s, cat, x), 0) for x in days(d, nxt - timedelta(days=1))) * w
                    total = int(round(total, -1))
                    if total <= 0:
                        continue
                    seq += 1
                    taxable = v[5] == "taxable"
                    supply = int(round(total / 1.1)) if taxable else total
                    invoices.append(dict(
                        approval_no=f"{d:%Y%m%d}-{'41' if taxable else '42'}000000-{seq:08d}",
                        store_code=s, direction="purchase", doc_type="tax_invoice" if taxable else "invoice",
                        issue_date=d, vendor_id=v[0], counterparty_name=v[1], counterparty_biz_no=v[3],
                        item_name=str(rng.choice(ITEM_NAMES[cat])), supply_amount=supply,
                        tax_amount=total - supply, total_amount=total))
    inv = pd.DataFrame(invoices)

    # 지급 스케줄
    def pay_date(v, d: date) -> date:
        cycle = v[6]
        if cycle == "weekly":
            monday = d - timedelta(days=d.weekday()) + timedelta(days=7)
            return next_business_day(monday)
        if cycle == "semimonthly":
            if d.day <= 15:
                return prev_business_day(month_end(d))
            y, m = (d.year + (d.month == 12), d.month % 12 + 1)
            return next_business_day(date(y, m, 15))
        y, m = (d.year + (d.month == 12), d.month % 12 + 1)
        return next_business_day(safe_day(y, m, v[7]))

    inv["pay_date"] = [pay_date(VENDOR[vid], d) for vid, d in zip(inv.vendor_id, inv.issue_date)]
    for (s, vid, pd_), g in inv.groupby(["store_code", "vendor_id", "pay_date"]):
        if not (START <= pd_ <= END):
            continue
        v = VENDOR[vid]
        dt = at(pd_, 10, 15)
        amt = int(g.total_amount.sum())
        L.add(PURCH_ACC[s], dt, -amt, "타행이체", v[2], f"cogs_{v[4]}", vendor=vid)
        if s == "PN" and vid == 131 and pd_ == date(2026, 7, 10):          # 이상: 이중 지급
            L.add(PURCH_ACC[s], dt + timedelta(hours=2, minutes=7), -amt, "타행이체", v[2], f"cogs_{v[4]}",
                  vendor=vid, anomaly=5)
    return inv.drop(columns=["pay_date"])


# =====================================================================
# 8. 고정비·인건비·세금·기타
# =====================================================================
CP_DESC = {"rent": "타행이체", "maintenance": "타행이체", "supplies": "타행이체", "card_corp": "카드대금",
           "interest": "대출이자", "fees": "타행이체"}


def months():
    y, m = START.year, START.month
    while date(y, m, 1) <= END:
        yield y, m
        y, m = (y + (m == 12), m % 12 + 1)


def gen_fixed_costs(pay: pd.DataFrame):
    fc = fixed_cost_rows()
    store_sales = pay.groupby("store_code").total_sales.mean().to_dict()
    for y, m in months():
        for (s, name, cat, cp, amt, day, acc, var) in fc:
            d = next_business_day(safe_day(y, m, day))
            if d > END:
                continue
            a = float(amt)
            if cat == "rent" and y >= 2026:
                a *= 1.03
            if var:
                if cat == "utility_elec":
                    a *= ELEC_SEASON[(m - 2) % 12] * lognorm(0.06)        # 전월 사용분
                elif cat == "utility_gas":
                    a *= GAS_SEASON[(m - 2) % 12] * lognorm(0.10)
                elif cat == "card_corp":
                    a *= lognorm(0.25)
                else:
                    a *= lognorm(0.08)
            anomaly = None
            if s == "TG" and cat == "utility_elec" and (y, m) == (2026, 9):
                a *= 1.8                                                # 이상: 냉장설비 고장 전력 급증
                anomaly = 7
            L.add(acc, at(d, 9, 15), -int(round(a, -1)), CP_DESC.get(cat, "CMS"), cp, cat, anomaly=anomaly)


def gen_payroll():
    emp = []
    for s, n in HEADCOUNT.items():
        for i in range(n):
            name = str(rng.choice(SURNAMES)) + str(rng.choice(GIVEN))
            if s == "HQ":
                gross = [8_000_000, 4_200_000, 3_300_000][i]
            elif i == 0:
                gross = 5_200_000
            elif i <= 2:
                gross = 3_400_000
            else:
                gross = int(round(rng.uniform(2_100_000, 2_600_000), -4))
            emp.append((s, name, gross, i == 0))
    for y, m in months():
        raise_ = 1.03 if y >= 2026 else 1.0
        pay_d = prev_business_day(safe_day(y, m, 10))
        ins_d = next_business_day(safe_day(y, m, 10))
        gross_tot = 0
        for s, name, gross, _ in emp:
            g = gross * raise_
            gross_tot += g
            if pay_d <= END:
                L.add(HQ_PAYROLL, at(pay_d, 9, 11), -int(round(g * 0.9, -1)), "급여이체", name, "payroll",
                      memo=f"{m}월급여")
        if ins_d <= END:
            for cp, r in (("국민연금공단", 0.09), ("국민건강보험공단", 0.0799), ("근로복지공단", 0.025)):
                L.add(HQ_TAX, at(ins_d, 9, 12), -int(round(gross_tot * r, -1)), "CMS", cp, "social_ins")
            L.add(HQ_TAX, at(ins_d, 13, 15), -int(round(gross_tot * 0.03, -1)), "국세납부", "국세(원천세)", "withholding")
    # 명절 상여
    for h in MAJOR_HOLIDAYS:
        d = prev_business_day(h - timedelta(days=5))
        if START <= d <= END:
            for s, name, gross, mgr in emp:
                L.add(HQ_PAYROLL, at(d, 9, 11), -(500_000 if mgr else 300_000), "상여이체", name, "payroll",
                      memo="명절상여")
    return sum(e[2] for e in emp)


def gen_taxes(cat_df: pd.DataFrame, inv: pd.DataFrame):
    cat_df = cat_df.copy()
    cat_df["q"] = [(d.year, (d.month - 1) // 3 + 1) for d in cat_df.sales_date]
    cat_df["out_vat"] = cat_df.net_sales * cat_df.category_code.map(TAXABLE_SHARE) / 11
    out_vat = cat_df.groupby("q").out_vat.sum()
    inv = inv.copy()
    inv["q"] = [(d.year, (d.month - 1) // 3 + 1) for d in inv.issue_date]
    in_vat = inv.groupby("q").tax_amount.sum()
    opex_in = 3 * (18e6 + 12e6 + 9e6 + 9e6) / 11              # 임차료·관리비 등 매입세액 근사
    due = {(2024, 4): date(2025, 1, 25), (2025, 1): date(2025, 4, 25), (2025, 2): date(2025, 7, 25),
           (2025, 3): date(2025, 10, 25), (2025, 4): date(2026, 1, 25), (2026, 1): date(2026, 4, 25),
           (2026, 2): date(2026, 7, 25), (2026, 3): date(2026, 10, 25)}
    for q, d in due.items():
        ov, iv = out_vat.get(q, 0), in_vat.get(q, 0)
        if q == (2024, 4):                                       # 10월분 미시뮬레이션 → 11~12월 1.5배
            ov, iv = ov * 1.5, iv * 1.5
        amt = int(round(max(0, ov - iv - opex_in), -1))
        L.add(HQ_TAX, at(next_business_day(d), 10, 14), -amt, "국세납부", "국세(부가세)", "vat",
              memo=f"{q[0]}년 {q[1]}분기 부가세")
    for d, cp, amt in ((date(2025, 3, 31), "국세(법인세)", 32_000_000),
                       (date(2025, 4, 30), "지방세(지방소득세)", 3_200_000),
                       (date(2025, 8, 31), "국세(법인세)", 16_000_000),
                       (date(2026, 3, 31), "국세(법인세)", 38_000_000),
                       (date(2026, 4, 30), "지방세(지방소득세)", 3_800_000),
                       (date(2026, 8, 31), "국세(법인세)", 19_000_000)):
        L.add(HQ_TAX, at(next_business_day(d), 10, 14), -amt, "국세납부", cp, "corp_tax")


def gen_one_offs(promos: list[dict]):
    # 이상(6) 자금 경색: 대출 원금 상환 + 냉장설비 교체 + 설 매입 집중
    L.add(HQ_MAIN, at(date(2026, 1, 20), 10, 11), -300_000_000, "대출상환", "기업은행 대출원금", "loan_principal",
          anomaly=6)
    L.add(HQ_MAIN, at(date(2026, 2, 4), 14, 15), -85_000_000, "타행이체", "(주)대한냉동설비", "equipment",
          memo="냉장쇼케이스 교체", anomaly=6)
    L.add(HQ_MAIN, at(date(2025, 5, 14), 11, 12), -12_400_000, "타행이체", "(주)포스뱅크", "equipment",
          memo="POS 단말 교체")
    # 전단 인쇄비: 월말 합산 지급
    fl = defaultdict(int)
    for p in promos:
        fl[(p["store_code"], p["start_date"].year, p["start_date"].month)] += p["flyer_cost"]
    for (s, y, m), amt in fl.items():
        d = prev_business_day(month_end(date(y, m, 1)))
        if START <= d <= END:
            L.add(PURCH_ACC[s], at(d, 10, 15), -amt, "타행이체", "(주)한솔기획", "advertising")
    # 모호한 기타 거래 (미분류 큐 시연)
    for y, m in months():
        for acc, n in ((2, 3), (4, 2), (6, 2), (HQ_MAIN, 1)):
            for _ in range(n):
                d = next_business_day(safe_day(y, m, int(rng.integers(1, 28))))
                if d > END:
                    continue
                L.add(acc, at(d, 9, 15), -int(round(rng.uniform(10_000, 400_000), -3)), "인터넷뱅킹",
                      str(rng.choice(AMBIGUOUS)), "misc")


# =====================================================================
# 9. 자금 이동 시뮬레이션 (매출계좌 → 본사 → 결제·급여·세금 계좌)
# =====================================================================
FUNDED = {2: "PN", 4: "HP", 6: "TG", HQ_PAYROLL: None, HQ_TAX: None}
FUND_CP = {2: "이플러스평내매입", 4: "이플러스호평매입", 6: "이플러스퇴계원매입", HQ_PAYROLL: "이플러스급여", HQ_TAX: "이플러스세금"}
OPENING = {1: 5_000_000, 2: 5_000_000, 3: 5_000_000, 4: 5_000_000, 5: 5_000_000, 6: 5_000_000,
           HQ_MAIN: 0, HQ_PAYROLL: 2_000_000, HQ_TAX: 2_000_000}


def simulate_balances() -> pd.DataFrame:
    by_day = defaultdict(list)
    for e in L.events:
        by_day[e["tx_datetime"].date()].append(e)
    bal = dict(OPENING)
    out = []

    def post(e):
        e["seq"] = len(out)
        bal[e["account_id"]] += e["amount"]
        e["balance"] = bal[e["account_id"]]
        out.append(e)

    for d in days(START, END):
        todays = sorted(by_day.get(d, []), key=lambda e: e["tx_datetime"])
        for e in todays:
            post(e)
        # 화·금 16시: 매출계좌 잔액 집중
        if is_business_day(d) and d.weekday() in (1, 4):
            for i, s in enumerate(STORE_CODES):
                acc = SALES_ACC[s]
                amt = ((bal[acc] - SWEEP_KEEP) // 100_000) * 100_000
                if amt > 0:
                    n0 = len(L.events)
                    L.transfer(acc, HQ_MAIN, datetime.combine(d, time(16, 5 + i * 7)), amt,
                               "이플러스본사", f"이플러스{SHORT[s]}")
                    for e in L.events[n0:]:
                        post(e)
        # 17시: 다음날 출금 예정액 선충당
        tomorrow = by_day.get(d + timedelta(days=1), [])
        for i, acc in enumerate(FUNDED):
            need = -sum(e["amount"] for e in tomorrow if e["account_id"] == acc and e["amount"] < 0)
            short = need - (bal[acc] - FUND_BUFFER)
            if short > 0:
                amt = int(math.ceil(short / 1_000_000) * 1_000_000)
                n0 = len(L.events)
                L.transfer(HQ_MAIN, acc, datetime.combine(d, time(17, 2 + i * 5)), amt,
                           FUND_CP[acc], "이플러스본사")
                for e in L.events[n0:]:
                    post(e)
    df = pd.DataFrame(out)
    # 본사 통합자금(수동 계좌)의 기초잔액·대출상환액 보정
    #   - 자금경색 구간(2026-01-15 ~ 02-28) 이전: 최저 2.5억 이상
    #   - 자금경색 구간: 최저 약 1.2억 (경보선 2억 하회)
    #   - 이후: 경보선 2억 이상 유지
    is_hq = df.account_id == HQ_MAIN
    w0, w1 = datetime(2026, 1, 15), datetime(2026, 3, 1)
    hq = df[is_hq]
    pre, win, post = hq[hq.tx_datetime < w0], hq[(hq.tx_datetime >= w0) & (hq.tx_datetime < w1)], hq[hq.tx_datetime >= w1]
    shift = int(math.ceil((250_000_000 - pre.balance.min()) / 10_000_000) * 10_000_000)
    delta = max(0, int((shift + win.balance.min() - 120_000_000) // 10_000_000 * 10_000_000))
    p_idx = df.index[is_hq & (df.true_category == "loan_principal")][0]
    df.loc[p_idx, "amount"] -= delta
    df.loc[is_hq & (df.seq >= df.loc[p_idx, "seq"]), "balance"] -= delta
    df.loc[is_hq, "balance"] += shift
    OPENING[HQ_MAIN] = shift
    # 자금 부족 후 운전자금 재대출로 회복 (이후 구간 최저 2.3억 이상)
    post_min = df[is_hq & (df.tx_datetime >= w1)].balance.min()
    comp = int(math.ceil(max(0, 230_000_000 - post_min) / 10_000_000) * 10_000_000)
    if comp:
        cdt = datetime(2026, 2, 26, 10, 31, 12)
        df.loc[is_hq & (df.tx_datetime > cdt), "balance"] += comp
        prev_bal = df[is_hq & (df.tx_datetime < cdt)].sort_values(["tx_datetime", "seq"]).balance.iloc[-1]
        row = dict(account_id=HQ_MAIN, tx_datetime=cdt, amount=comp, description="대출실행",
                   counterparty="기업은행 대출실행", memo="운전자금 대출", true_category="borrowing",
                   true_vendor_id=np.nan, true_transfer_group=np.nan, anomaly_id=6, balance=prev_bal + comp,
                   seq=df.seq.max() + 1)
        df = pd.concat([df, pd.DataFrame([row])], ignore_index=True)
    return df


# =====================================================================
# 10. 분류 규칙 · 이상 정답지
# =====================================================================
def classification_rules():
    rules = []
    add = lambda pr, f, pat, dr, cat, vid=None, note=None: rules.append(dict(  # noqa: E731
        priority=pr, match_field=f, pattern=pat, direction=dr, category_code=cat, vendor_id=vid,
        is_active=True, note=note))
    add(10, "counterparty", "이플러스%", "any", "internal", note="지점·본사 계좌 간 이체")
    for c in CARD_COMPANIES:
        add(20, "counterparty", c[2], "in", "sales_card")
    add(20, "counterparty", "시재입금", "in", "sales_cash")
    add(20, "counterparty", "경기지역화폐", "in", "sales_local")
    add(20, "counterparty", "우아한형제들", "in", "sales_delivery")
    add(20, "counterparty", "쿠팡이츠", "in", "sales_delivery")
    for v in VENDORS:
        if v[2] in ("박상철", "김대성", "이정숙"):
            continue          # 개인 명의 출금은 규칙 없음 → 담당자 분류 필요
        add(30, "counterparty", v[2], "out", f"cogs_{v[4]}", v[0])
    seen = set()
    for (_, _, cat, cp, *_rest) in fixed_cost_rows():
        if cp not in seen:
            seen.add(cp)
            add(40, "counterparty", cp, "out", cat)
    for cp, cat in (("(주)한솔기획", "advertising"), ("국민연금공단", "social_ins"), ("국민건강보험공단", "social_ins"),
                    ("근로복지공단", "social_ins"), ("국세(부가세)", "vat"), ("국세(법인세)", "corp_tax"),
                    ("지방세(지방소득세)", "corp_tax"), ("국세(원천세)", "withholding"),
                    ("기업은행 대출원금", "loan_principal")):
        add(40, "counterparty", cp, "out", cat)
    add(40, "counterparty", "기업은행 대출실행", "in", "borrowing")
    add(50, "description", "급여이체", "out", "payroll")
    add(50, "description", "상여이체", "out", "payroll")
    return rules


ANOMALIES = [
    (1, "card_deposit_missing", "HP", date(2026, 9, 14), date(2026, 9, 16),
     "호평점 삼성카드 2026-09-14 승인분 입금 누락", "승인 대비 정산·입금 없음 (예정일 2026-09-16 경과)"),
    (2, "card_fee_overcharge", "TG", date(2026, 6, 1), END,
     "퇴계원점 현대카드 수수료 1.75% 적용 (계약 1.45%)", "실수수료율 vs 계약 수수료율 차이 0.3%p"),
    (3, "cash_deposit_shortfall", "TG", date(2026, 8, 3), date(2026, 8, 23),
     "퇴계원점 현금 시재 입금이 POS 현금매출의 약 85%", "POS 현금매출 vs 통장 시재입금 누적 차이"),
    (4, "delivery_settlement_delay", "PN", date(2026, 10, 14), date(2026, 10, 28),
     "평내점 배달의민족 10/5~10/11 주간 정산 2주 지연", "예정 정산일(수)에 입금 없음"),
    (5, "duplicate_payment", "PN", date(2026, 7, 10), date(2026, 7, 10),
     "평내점 (주)동서식품유통 대금 동일 금액 2회 출금", "같은 날·같은 거래처·같은 금액 출금 중복"),
    (6, "cash_crunch", "HQ", date(2026, 1, 20), date(2026, 2, 28),
     "대출원금 상환 + 냉장설비 8,500만 + 설 매입 집중으로 통합자금 경보선(2억) 하회 → 2/26 운전자금 재대출",
     "본사 통합자금 잔액 < min_balance, 13주 자금예측 경보"),
    (7, "abnormal_expense", "TG", date(2026, 9, 21), date(2026, 9, 21),
     "퇴계원점 9월 전기요금 평소의 약 1.8배 (냉장설비 고장)", "고정비 항목 전년·전월 대비 급증"),
]


# =====================================================================
# main
# =====================================================================
def main(out_dir: Path):
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "_truth").mkdir(exist_ok=True)

    weather = gen_weather()
    promos, promo_lookup = gen_promotions()
    pay, cat = gen_pos(weather, promo_lookup)
    appr, sett = gen_cards(pay)
    gen_other_receipts(pay)
    inv = gen_purchases(cat)
    gen_fixed_costs(pay)
    monthly_gross = gen_payroll()
    gen_taxes(cat, inv)
    gen_one_offs(promos)
    tx = simulate_balances()

    # ---- 정리 ----
    tx = tx.sort_values(["tx_datetime", "seq"]).reset_index(drop=True)
    tx["id"] = np.arange(1, len(tx) + 1)
    tx["deposit"] = tx.amount.clip(lower=0)
    tx["withdrawal"] = (-tx.amount).clip(lower=0)
    in_period = lambda df, c: df[(df[c] >= START) & (df[c] <= END)]  # noqa: E731
    pay, cat, appr = in_period(pay, "sales_date"), in_period(cat, "sales_date"), in_period(appr, "approval_date")
    sett, inv = in_period(sett, "approval_date"), in_period(inv, "issue_date")
    for df in (appr, sett, inv):
        df.insert(0, "id", np.arange(1, len(df) + 1))

    def w(name, df, cols=None):
        df = (df[cols] if cols else df).copy()
        for c in df.columns:      # 결측이 섞인 정수 컬럼이 0.0 형태로 저장되지 않도록
            if df[c].dtype.kind == "f" and (df[c].dropna() % 1 == 0).all():
                df[c] = df[c].astype("Int64")
        df.to_csv(out_dir / f"{name}.csv", index=False)

    w("stores", pd.DataFrame(STORES, columns=["code", "name", "store_type", "biz_no", "address", "area_pyeong",
                                              "opened_on", "sort_order"]))
    w("account_categories", pd.DataFrame(ACCOUNT_CATEGORIES, columns=["code", "name", "grp", "flow", "sort_order"]))
    w("pos_categories", pd.DataFrame(POS_CATEGORIES, columns=["code", "name", "sort_order"]))
    w("card_companies", pd.DataFrame([c[:4] for c in CARD_COMPANIES],
                                     columns=["code", "name", "deposit_label", "settle_lag_days"]))
    w("holidays", pd.DataFrame([(d, n, d in STORE_CLOSED) for d, n in sorted(HOLIDAYS.items()) if d >= START],
                               columns=["holiday_date", "name", "is_store_closed"]))
    w("bank_accounts", pd.DataFrame([dict(id=a[0], store_code=a[1], bank_name=a[2], account_no=a[3], alias=a[4],
                                          purpose=a[5], opening_date=START, opening_balance=OPENING[a[0]],
                                          min_balance=a[6]) for a in BANK_ACCOUNTS]))
    w("vendors", pd.DataFrame([dict(id=v[0], name=v[1], bank_label=v[2], biz_no=v[3], category=v[4], tax_type=v[5],
                                    payment_cycle=v[6], payment_day=v[7], is_active=True) for v in VENDORS]))
    fee_rows, fid = [], 1
    for s in STORE_CODES:
        for c in CARD_COMPANIES:
            fee_rows.append(dict(id=fid, store_code=s, card_company=c[0], fee_rate=contract_rate(s, c[0]),
                                 effective_from=date(2024, 2, 14)))
            fid += 1
    w("card_fee_contracts", pd.DataFrame(fee_rows))
    w("fixed_costs", pd.DataFrame([dict(id=i + 1, store_code=r[0], name=r[1], category_code=r[2], counterparty=r[3],
                                        amount=r[4], pay_day=r[5], account_id=r[6], is_variable=r[7])
                                   for i, r in enumerate(fixed_cost_rows())]))
    w("classification_rules", pd.DataFrame(classification_rules()))
    w("bank_transactions", tx, ["id", "account_id", "tx_datetime", "description", "counterparty", "deposit",
                                "withdrawal", "balance", "memo"])
    w("card_approvals", appr)
    w("card_settlements", sett)
    w("tax_invoices", inv)
    w("pos_daily_payment", pay)
    w("pos_daily_category", cat)
    w("promotions", pd.DataFrame([p for p in promos if p["end_date"] >= START and p["start_date"] <= END]))
    w("demo_anomalies", pd.DataFrame(ANOMALIES, columns=["id", "anomaly_type", "store_code", "start_date", "end_date",
                                                         "description", "expected_detection"]))
    w("_truth/bank_transactions_truth", tx, ["id", "true_category", "true_vendor_id", "true_transfer_group",
                                             "anomaly_id"])

    # ---- 요약 ----
    print(f"출력: {out_dir}")
    print(f"기간 {START} ~ {END}")
    for name, df in (("bank_transactions", tx), ("card_approvals", appr), ("card_settlements", sett),
                     ("tax_invoices", inv), ("pos_daily_payment", pay), ("pos_daily_category", cat)):
        print(f"  {name:20s} {len(df):>7,d} rows")
    print(f"  월 급여 총액(세전)   {monthly_gross:,.0f}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(Path(__file__).resolve().parent.parent / "data" / "demo"))
    main(Path(ap.parse_args().out))
