"""가상 마스터 데이터 (모든 상호·번호·인명은 가상)."""
from __future__ import annotations

from datetime import date

START = date(2025, 1, 1)
END = date(2026, 12, 15)
REGION = "남양주"
WEATHER_STATION = 108   # 기상청 ASOS 서울 (남양주에 ASOS 관측소 없음)
SEED = 20261216

# ---------------------------------------------------------------- 지점
STORES = [
    # code, name, type, biz_no, address, 평수, 개점일, sort
    ("HQ", "본사", "hq", "000-81-10001", "경기 남양주시 평내동 (가상)", None, date(2015, 3, 2), 0),
    ("PN", "평내점", "store", "000-85-10002", "경기 남양주시 평내동 (가상)", 420.0, date(2015, 3, 2), 1),
    ("HP", "호평점", "store", "000-85-10003", "경기 남양주시 호평동 (가상)", 300.0, date(2018, 9, 1), 2),
    ("TG", "퇴계원점", "store", "000-85-10004", "경기 남양주시 퇴계원읍 (가상)", 240.0, date(2020, 5, 15), 3),
]

# 매출 모델 파라미터
STORE_PARAMS = {
    #      일평균 순매출, 연성장률, 원가율 가산, 평균 객단가, 현금비중, 단축명
    "PN": dict(base=13_000_000, growth=0.04, cost_adj=0.000, ticket=34_000, cash=0.09, short="평내"),
    "HP": dict(base=9_000_000, growth=0.01, cost_adj=0.005, ticket=31_000, cash=0.10, short="호평"),
    "TG": dict(base=7_200_000, growth=-0.03, cost_adj=0.030, ticket=28_000, cash=0.13, short="퇴계원"),
}

# ---------------------------------------------------------------- 계정 분류
ACCOUNT_CATEGORIES = [
    ("sales_card", "카드매출 입금", "revenue", "in", 10),
    ("sales_cash", "현금매출 입금", "revenue", "in", 11),
    ("sales_local", "지역화폐 정산", "revenue", "in", 12),
    ("sales_delivery", "배달앱 정산", "revenue", "in", 13),
    ("cogs_produce", "매입-농산", "cogs", "out", 20),
    ("cogs_meat", "매입-정육", "cogs", "out", 21),
    ("cogs_seafood", "매입-수산", "cogs", "out", 22),
    ("cogs_grocery", "매입-공산", "cogs", "out", 23),
    ("cogs_deli", "매입-반찬", "cogs", "out", 24),
    ("cogs_household", "매입-생활용품", "cogs", "out", 25),
    ("payroll", "인건비(급여·상여)", "opex", "out", 30),
    ("social_ins", "4대보험", "opex", "out", 31),
    ("rent", "임대료", "opex", "out", 32),
    ("maintenance", "관리비", "opex", "out", 33),
    ("utility_elec", "전기료", "opex", "out", 34),
    ("utility_water", "수도료", "opex", "out", 35),
    ("utility_gas", "가스료", "opex", "out", 36),
    ("telecom", "통신비", "opex", "out", 37),
    ("security", "보안·용역", "opex", "out", 38),
    ("rental", "렌탈·유지보수", "opex", "out", 39),
    ("supplies", "소모품·포장재", "opex", "out", 40),
    ("advertising", "광고·전단", "opex", "out", 41),
    ("card_corp", "법인카드 대금", "opex", "out", 42),
    ("equipment", "설비·비품", "opex", "out", 43),
    ("fees", "지급수수료(세무 등)", "opex", "out", 44),
    ("interest", "이자비용", "non_operating", "out", 50),
    ("loan_principal", "차입금 상환", "non_operating", "out", 51),
    ("borrowing", "차입금 입금", "non_operating", "in", 52),
    ("vat", "부가가치세", "tax", "out", 60),
    ("corp_tax", "법인세·지방소득세", "tax", "out", 61),
    ("withholding", "원천세", "tax", "out", 62),
    ("internal", "내부이체", "transfer", "both", 70),
    ("misc", "기타", "other", "both", 90),
]

POS_CATEGORIES = [
    ("produce", "농산", 1),
    ("meat", "정육", 2),
    ("seafood", "수산", 3),
    ("grocery", "공산(가공식품)", 4),
    ("deli", "반찬·즉석", 5),
    ("household", "생활용품", 6),
]
CAT_SHARE = {"produce": 0.27, "meat": 0.20, "seafood": 0.08, "grocery": 0.30, "deli": 0.07, "household": 0.08}
COST_RATIO = {"produce": 0.71, "meat": 0.69, "seafood": 0.70, "grocery": 0.795, "deli": 0.60, "household": 0.76}
# 과세 매출 비중 (부가세 계산용)
TAXABLE_SHARE = {"produce": 0.0, "meat": 0.15, "seafood": 0.10, "grocery": 1.0, "deli": 1.0, "household": 1.0}

# ---------------------------------------------------------------- 카드사
CARD_COMPANIES = [
    # code, name, 적요명, 입금 영업일, 결제 비중
    ("SH", "신한카드", "신한카드", 2, 0.22),
    ("KB", "KB국민카드", "KB국민카드", 2, 0.18),
    ("SS", "삼성카드", "삼성카드", 2, 0.15),
    ("HD", "현대카드", "현대카드", 2, 0.12),
    ("LT", "롯데카드", "롯데카드", 3, 0.09),
    ("HN", "하나카드", "하나카드", 2, 0.09),
    ("WR", "우리카드", "우리카드", 3, 0.08),
    ("BC", "비씨카드", "BC카드", 3, 0.07),
]
# 가맹점 수수료율: 연매출 30억 초과(평내·호평) 일반, 퇴계원은 30억 이하 우대
FEE_GENERAL = {"SH": 0.0190, "KB": 0.0192, "SS": 0.0195, "HD": 0.0193, "LT": 0.0198, "HN": 0.0189, "WR": 0.0187, "BC": 0.0185}
FEE_PREFERRED = {k: 0.0145 for k in FEE_GENERAL}

# ---------------------------------------------------------------- 계좌
BANK_ACCOUNTS = [
    # id, store, bank, account_no, alias, purpose, min_balance
    (1, "PN", "NH농협은행", "999-0101-1101-01", "평내 매출입금", "sales_in", 0),
    (2, "PN", "IBK기업은행", "999-0102-2201-02", "평내 매입결제", "purchase_out", 0),
    (3, "HP", "NH농협은행", "999-0101-1102-03", "호평 매출입금", "sales_in", 0),
    (4, "HP", "IBK기업은행", "999-0102-2202-04", "호평 매입결제", "purchase_out", 0),
    (5, "TG", "NH농협은행", "999-0101-1103-05", "퇴계원 매출입금", "sales_in", 0),
    (6, "TG", "IBK기업은행", "999-0102-2203-06", "퇴계원 매입결제", "purchase_out", 0),
    (7, "HQ", "IBK기업은행", "999-0102-2200-07", "본사 통합자금", "hq_main", 200_000_000),
    (8, "HQ", "신한은행", "999-0103-3300-08", "본사 급여", "payroll", 0),
    (9, "HQ", "KB국민은행", "999-0104-4400-09", "본사 세금·보험", "tax", 0),
]
SALES_ACC = {"PN": 1, "HP": 3, "TG": 5}
PURCH_ACC = {"PN": 2, "HP": 4, "TG": 6}
HQ_MAIN, HQ_PAYROLL, HQ_TAX = 7, 8, 9
SWEEP_KEEP = 5_000_000      # 매출계좌 잔류 금액
FUND_BUFFER = 3_000_000     # 결제계좌 최소 유지 금액

# ---------------------------------------------------------------- 매입처
# id, 상호, 통장표기, 사업자번호, 분류, 과세, 지급주기, 지급일, 배송요일(0=월), 거래지점
VENDORS = [
    (101, "(주)구리청과도매", "구리청과", "000-81-20101", "produce", "exempt", "weekly", 0, [0, 1, 2, 3, 4, 5], ["PN", "HP", "TG"]),
    (102, "한빛농산", "박상철", "000-01-20102", "produce", "exempt", "weekly", 0, [0, 1, 2, 3, 4, 5], ["PN", "HP"]),
    (103, "(주)경기친환경농산", "경기친환경", "000-81-20103", "produce", "exempt", "weekly", 0, [1, 3, 5], ["PN"]),
    (104, "푸른들영농조합", "푸른들영농", "000-82-20104", "produce", "exempt", "weekly", 0, [0, 2, 4], ["TG"]),
    (111, "(주)한우마을축산", "한우마을축산", "000-81-20111", "meat", "exempt", "semimonthly", None, [0, 2, 4], ["PN", "HP", "TG"]),
    (112, "대성미트", "김대성", "000-01-20112", "meat", "exempt", "semimonthly", None, [1, 3, 5], ["PN"]),
    (121, "(주)노량진수산유통", "노량진수산", "000-81-20121", "seafood", "exempt", "weekly", 0, [1, 3, 5], ["PN", "HP", "TG"]),
    (131, "(주)동서식품유통", "동서식품유통", "000-81-20131", "grocery", "taxable", "monthly", 10, [1], ["PN", "HP", "TG"]),
    (132, "(주)남양주종합식품", "남양주종합식품", "000-81-20132", "grocery", "taxable", "monthly", 10, [2], ["PN", "HP", "TG"]),
    (133, "(주)한국음료물류", "한국음료물류", "000-81-20133", "grocery", "taxable", "monthly", 25, [3], ["PN", "HP", "TG"]),
    (134, "(주)경기유업대리점", "경기유업", "000-81-20134", "grocery", "taxable", "monthly", 25, [0, 3], ["PN", "HP", "TG"]),
    (135, "(주)대한주류도매", "대한주류", "000-81-20135", "grocery", "taxable", "monthly", 10, [4], ["PN", "HP", "TG"]),
    (136, "(주)스낵월드", "스낵월드", "000-81-20136", "grocery", "taxable", "monthly", 25, [1], ["PN", "HP"]),
    (141, "(주)엄마손반찬", "엄마손반찬", "000-81-20141", "deli", "taxable", "semimonthly", None, [0, 2, 4], ["PN", "HP", "TG"]),
    (142, "정성찬방", "이정숙", "000-01-20142", "deli", "taxable", "semimonthly", None, [1, 3, 5], ["PN"]),
    (151, "(주)생활나라유통", "생활나라", "000-81-20151", "household", "taxable", "monthly", 25, [0], ["PN", "HP", "TG"]),
    (152, "(주)클린하우스", "클린하우스", "000-81-20152", "household", "taxable", "monthly", 25, [3], ["PN", "HP"]),
]
# 지점·분류 내 매입처 비중 (명시 없으면 균등)
VENDOR_WEIGHT = {101: 1.4, 102: 0.8, 103: 0.5, 104: 0.7, 111: 1.5, 112: 0.6, 141: 1.3, 142: 0.6, 151: 1.2, 152: 0.6}
ITEM_NAMES = {
    "produce": ["채소류 외", "과일류 외", "엽채류 외", "근채류 외"],
    "meat": ["한우·한돈 정육 외", "돈육 삼겹살 외", "계육 외"],
    "seafood": ["생선류 외", "패류·갑각류 외", "냉동수산 외"],
    "grocery": ["가공식품 외", "음료 외", "유제품 외", "주류 외", "과자류 외"],
    "deli": ["반찬류 외", "즉석식품 외"],
    "household": ["생활용품 외", "세제·위생용품 외"],
}

# ---------------------------------------------------------------- 고정비
# store, name, category, counterparty, amount, pay_day, account, variable
def fixed_cost_rows():
    rows = []
    scale = {"PN": 1.0, "HP": 0.72, "TG": 0.56}
    landlord = {"PN": "(주)평내프라자", "HP": "호평타워관리단", "TG": "(주)퇴계원상가"}
    rent = {"PN": 18_000_000, "HP": 12_000_000, "TG": 9_000_000}
    for s in ("PN", "HP", "TG"):
        a = PURCH_ACC[s]
        k = scale[s]
        rows += [
            (s, "임대료", "rent", landlord[s], rent[s], 5, a, False),
            (s, "관리비", "maintenance", landlord[s] + "관리", int(3_800_000 * k), 25, a, True),
            (s, "전기요금", "utility_elec", "한국전력공사", int(5_500_000 * k), 20, a, True),
            (s, "수도요금", "utility_water", "남양주시상수도", int(450_000 * k), 25, a, True),
            (s, "도시가스", "utility_gas", "경기도시가스", int(300_000 * k), 27, a, True),
            (s, "통신·인터넷", "telecom", "KT", int(280_000 * k), 21, a, False),
            (s, "무인경비", "security", "에스원", 330_000, 26, a, False),
            (s, "POS유지보수", "rental", "(주)포스뱅크", 250_000, 15, a, False),
            (s, "포장재·소모품", "supplies", "(주)대성포장", int(2_800_000 * k), 25, a, True),
        ]
    rows += [
        ("HQ", "법인카드 대금", "card_corp", "신한카드(법인)", 4_500_000, 15, HQ_MAIN, True),
        ("HQ", "운전자금대출 이자", "interest", "기업은행 대출이자", 6_000_000, 20, HQ_MAIN, False),
        ("HQ", "세무기장료", "fees", "한결세무회계", 550_000, 25, HQ_MAIN, False),
    ]
    return rows

# 계절 계수
ELEC_SEASON = [1.25, 1.20, 1.00, 0.90, 0.95, 1.20, 1.55, 1.65, 1.25, 0.95, 1.00, 1.20]
GAS_SEASON = [2.2, 2.0, 1.4, 0.9, 0.6, 0.4, 0.3, 0.3, 0.4, 0.8, 1.4, 2.0]

# ---------------------------------------------------------------- 직원 (가상 인명)
SURNAMES = list("김이박최정강조윤장임한오서신권황안송류홍")
GIVEN = ["민준", "서연", "지훈", "수빈", "현우", "지민", "예진", "동현", "은지", "성민", "유진", "정우",
         "하은", "준호", "미경", "영숙", "경희", "상훈", "혜진", "태윤", "소영", "재석", "나연", "승호"]
HEADCOUNT = {"PN": 11, "HP": 8, "TG": 6, "HQ": 3}

# 정답 미분류용 모호 거래 상대
AMBIGUOUS = ["김영수", "이정민", "(주)에스케이", "홍길*", "현금인출", "스마트폰뱅킹", "정OO", "(주)에이치앤"]
