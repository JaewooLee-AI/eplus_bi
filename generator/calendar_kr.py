"""한국 공휴일 · 은행 영업일 유틸 (2024-12 ~ 2026-12)."""
from __future__ import annotations

from datetime import date, timedelta

HOLIDAYS: dict[date, str] = {
    date(2024, 12, 25): "성탄절",
    date(2025, 1, 1): "신정",
    date(2025, 1, 27): "임시공휴일",
    date(2025, 1, 28): "설날 연휴",
    date(2025, 1, 29): "설날",
    date(2025, 1, 30): "설날 연휴",
    date(2025, 3, 1): "삼일절",
    date(2025, 3, 3): "대체공휴일(삼일절)",
    date(2025, 5, 5): "어린이날·부처님오신날",
    date(2025, 5, 6): "대체공휴일",
    date(2025, 6, 3): "제21대 대통령선거",
    date(2025, 6, 6): "현충일",
    date(2025, 8, 15): "광복절",
    date(2025, 10, 3): "개천절",
    date(2025, 10, 5): "추석 연휴",
    date(2025, 10, 6): "추석",
    date(2025, 10, 7): "추석 연휴",
    date(2025, 10, 8): "대체공휴일(추석)",
    date(2025, 10, 9): "한글날",
    date(2025, 12, 25): "성탄절",
    date(2026, 1, 1): "신정",
    date(2026, 2, 16): "설날 연휴",
    date(2026, 2, 17): "설날",
    date(2026, 2, 18): "설날 연휴",
    date(2026, 3, 1): "삼일절",
    date(2026, 3, 2): "대체공휴일(삼일절)",
    date(2026, 5, 5): "어린이날",
    date(2026, 5, 24): "부처님오신날",
    date(2026, 5, 25): "대체공휴일(부처님오신날)",
    date(2026, 6, 3): "전국동시지방선거",
    date(2026, 6, 6): "현충일",
    date(2026, 8, 15): "광복절",
    date(2026, 8, 17): "대체공휴일(광복절)",
    date(2026, 9, 24): "추석 연휴",
    date(2026, 9, 25): "추석",
    date(2026, 9, 26): "추석 연휴",
    date(2026, 10, 3): "개천절",
    date(2026, 10, 5): "대체공휴일(개천절)",
    date(2026, 10, 9): "한글날",
    date(2026, 12, 25): "성탄절",
}

# 설·추석 당일: 매장 휴무 + 전후 매출 급변
MAJOR_HOLIDAYS = [date(2025, 1, 29), date(2025, 10, 6), date(2026, 2, 17), date(2026, 9, 25)]
STORE_CLOSED = set(MAJOR_HOLIDAYS)


def is_business_day(d: date) -> bool:
    return d.weekday() < 5 and d not in HOLIDAYS


def next_business_day(d: date) -> date:
    """d 가 영업일이면 d, 아니면 다음 영업일."""
    while not is_business_day(d):
        d += timedelta(days=1)
    return d


def prev_business_day(d: date) -> date:
    while not is_business_day(d):
        d -= timedelta(days=1)
    return d


def add_business_days(d: date, n: int) -> date:
    """d 이후 n 번째 영업일 (d 자체는 세지 않음)."""
    cur = d
    while n > 0:
        cur += timedelta(days=1)
        if is_business_day(cur):
            n -= 1
    return cur


def major_holiday_offset(d: date) -> int | None:
    """가장 가까운 설·추석 당일 대비 일수 차 (-7 ~ +3 범위만)."""
    for h in MAJOR_HOLIDAYS:
        off = (d - h).days
        if -7 <= off <= 3:
            return off
    return None


def month_end(d: date) -> date:
    nxt = date(d.year + (d.month == 12), d.month % 12 + 1, 1)
    return nxt - timedelta(days=1)


def safe_day(year: int, month: int, day: int) -> date:
    """해당 월에 day 가 없으면 말일."""
    last = month_end(date(year, month, 1)).day
    return date(year, month, min(day, last))
