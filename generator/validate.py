"""생성된 가상 데이터의 정합성·현실성 검증.

    python3 generator/validate.py [--dir data/demo]
"""
from __future__ import annotations

import argparse
import fnmatch
import sys
from pathlib import Path

import pandas as pd

ok_all = True


def check(name: str, cond: bool, detail: str = ""):
    global ok_all
    ok_all &= bool(cond)
    print(f"  [{'OK' if cond else 'FAIL'}] {name}" + (f" — {detail}" if detail else ""))


def main(d: Path):
    r = lambda n, **k: pd.read_csv(d / f"{n}.csv", **k)  # noqa: E731
    tx = r("bank_transactions", parse_dates=["tx_datetime"])
    truth = r("_truth/bank_transactions_truth")
    acc = r("bank_accounts")
    pay, cat = r("pos_daily_payment"), r("pos_daily_category")
    appr, sett, inv = r("card_approvals"), r("card_settlements"), r("tax_invoices")
    rules = r("classification_rules")
    tx = tx.merge(truth, on="id")
    tx["amount"] = tx.deposit - tx.withdrawal
    years = 349 / 365 + 1   # 2025-01-01 ~ 2026-12-15

    print("\n[1] 정합성")
    bad_bal = 0
    for a, g in tx.sort_values("id").groupby("account_id"):
        ob = acc.set_index("id").opening_balance[a]
        bad_bal += int(((ob + g.amount.cumsum()) != g.balance).sum())
    check("거래 후 잔액 = 기초잔액 + 누적 입출금", bad_bal == 0, f"불일치 {bad_bal}건")
    neg = tx[tx.balance < 0]
    check("모든 계좌 잔액 ≥ 0", neg.empty, f"음수 {len(neg)}건")
    check("POS 결제수단 합계 = 총매출",
          (pay.card_sales + pay.cash_sales + pay.local_currency_sales + pay.delivery_sales == pay.total_sales).all())
    cs = cat.groupby(["store_code", "sales_date"]).net_sales.sum().rename("cat")
    m = pay.set_index(["store_code", "sales_date"]).join(cs)
    check("POS 대분류 합계 = 총매출", (m.cat == m.total_sales).all())
    ap = appr.assign(net=appr.approval_amount - appr.cancel_amount).groupby(["store_code", "approval_date"]).net.sum()
    m = pay.set_index(["store_code", "sales_date"]).card_sales
    check("카드 승인(취소 차감) = POS 카드매출", (ap.reindex(m.index) == m).all())
    check("정산 실입금 = 매출 - 수수료", (sett.sales_amount - sett.fee_amount == sett.deposit_amount).all())
    check("세금계산서 공급가 + 세액 = 합계", (inv.supply_amount + inv.tax_amount == inv.total_amount).all())
    tg = tx[tx.true_transfer_group.notna()].groupby("true_transfer_group").amount.agg(["sum", "count"])
    check("내부이체는 짝(출금=입금)으로 존재", ((tg["sum"] == 0) & (tg["count"] == 2)).all(), f"{len(tg):,}쌍")
    card_bank = tx[tx.true_category == "sales_card"].deposit.sum()
    sett_in = sett[sett.deposit_date >= "2025-01-01"].deposit_amount.sum()
    check("카드 통장입금 합계 ≈ 정산 실입금 합계(기간 내)", abs(card_bank - sett_in) / sett_in < 0.01,
          f"통장 {card_bank:,.0f} / 정산 {sett_in:,.0f}")

    print("\n[2] 현실성 (연환산)")
    sales = pay.groupby("store_code").total_sales.sum() / years
    for s, v in sales.items():
        print(f"     {s} 연매출 {v / 1e8:6.1f}억  일평균 {pay[pay.store_code == s].total_sales.mean() / 1e4:,.0f}만원")
    tot_sales = pay.total_sales.sum()
    cogs = tx[tx.true_category.str.startswith("cogs_")].withdrawal.sum()
    check("매출원가율(지급 기준) 72~80%", 0.72 <= cogs / tot_sales <= 0.80, f"{cogs / tot_sales:.1%}")
    for s in ("PN", "HP", "TG"):
        cr = inv[inv.store_code == s].total_amount.sum() / pay[pay.store_code == s].total_sales.sum()
        print(f"     {s} 원가율(세금계산서 기준) {cr:.1%}")
    labor = tx[tx.true_category.isin(["payroll", "social_ins"])].withdrawal.sum()
    check("인건비율 8~13%", 0.08 <= labor / tot_sales <= 0.13, f"{labor / tot_sales:.1%}")
    fee = sett.fee_amount.sum() / sett.sales_amount.sum()
    check("평균 카드수수료율 1.4~2.0%", 0.014 <= fee <= 0.020, f"{fee:.2%}")
    by = tx[~tx.true_category.isin(["internal"])].groupby(tx.true_category).amount.sum()
    op = by.sum()
    print(f"     기간 순현금흐름(내부이체 제외) {op / 1e8:,.2f}억 → 연 {op / years / 1e8:,.2f}억")
    hq = tx[tx.account_id == 7]
    lo = hq.loc[hq.balance.idxmin()]
    check("본사 통합자금 최저잔액이 2026-01~02 (자금경색 시나리오)",
          lo.tx_datetime.year == 2026 and lo.tx_datetime.month in (1, 2),
          f"{lo.tx_datetime:%Y-%m-%d} {lo.balance:,.0f}")
    other = hq[(hq.tx_datetime < "2026-01-15") | (hq.tx_datetime >= "2026-03-01")]
    check("자금경색 구간 외에는 경보선(2억) 이상", other.balance.min() >= 200_000_000,
          f"구간 외 최저 {other.balance.min():,.0f}")
    print(f"     본사 기초 {acc.set_index('id').opening_balance[7]:,.0f} → 기말 {hq.balance.iloc[-1]:,.0f}")

    print("\n[3] 이상 시나리오 존재")
    for aid, n in tx.anomaly_id.value_counts().sort_index().items():
        print(f"     anomaly {int(aid)}: 통장거래 {n}건")
    missing = appr.merge(sett, on=["store_code", "approval_date", "card_company"], how="left", indicator=True)
    missing = missing[(missing._merge == "left_only") & (missing.approval_date <= "2026-12-08")]
    check("카드 입금 누락 1건 (HP·SS·2026-09-14)", len(missing) == 1,
          missing[["store_code", "approval_date", "card_company"]].to_string(index=False, header=False))

    print("\n[4] 자동분류 규칙 적용 시뮬레이션 (ETL 사전 점검)")
    rules = rules.sort_values("priority")
    pred = []
    for t in tx.itertuples():
        hit = None
        for rr in rules.itertuples():
            if rr.direction == "in" and t.deposit == 0 or rr.direction == "out" and t.withdrawal == 0:
                continue
            val = t.counterparty if rr.match_field == "counterparty" else t.description
            if fnmatch.fnmatchcase(val, rr.pattern.replace("%", "*")):
                hit = rr.category_code
                break
        pred.append(hit)
    tx["pred"] = pred
    cov = tx.pred.notna().mean()
    acc_ = (tx.pred == tx.true_category)[tx.pred.notna()].mean()
    check("규칙 적중률 ≥ 99% (분류된 건 중)", acc_ >= 0.99, f"{acc_:.2%}")
    print(f"     분류율 {cov:.1%}  → 미분류 {tx.pred.isna().sum():,}건 (담당자 분류 큐)")
    print("     미분류 상위:", tx[tx.pred.isna()].counterparty.value_counts().head(6).to_dict())

    print("\n결과:", "모두 통과" if ok_all else "실패 항목 있음")
    return 0 if ok_all else 1


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--dir", default=str(Path(__file__).resolve().parent.parent / "data" / "demo"))
    sys.exit(main(Path(ap.parse_args().dir)))
