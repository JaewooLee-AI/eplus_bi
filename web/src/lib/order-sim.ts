/**
 * 신선 발주 시뮬레이션 (브라우저에서 실행, 순수 함수)
 *
 * 품목마다 같은 "수요 시나리오"(난수) 위에서 두 발주 방식을 돌려 비교한다.
 *  - 기존 방식: 최근 4주 같은 요일 평균 판매 × (1 + 여유분) 까지 채움 (예측·원가 정보 없음)
 *  - AI 발주: 날씨·요일·행사를 반영한 예측 수요의 분포에서, 품목의 마진·처분가·유통기한을 따져
 *             이익이 가장 큰 수준(분위수)까지 채움. 이 수준은 별도의 학습용 시나리오로 고른다.
 *
 * 하루 흐름: 아침 입고 → 판매(오래된 것부터) → 마지막 판매일 재고는 마감 할인 → 남으면 폐기
 * 기간 끝 재고는 남은 유통기한 비율만큼 원가로 평가 (과잉 재고가 공짜가 되지 않도록).
 */
import type { FreshItem } from "@/lib/fresh-items";

export type ItemDay = { mu: number; base: number; sigma: number }; // 기대 수요(개), 기준 판매(개), log 표준편차
export type SimItem = FreshItem & { days: ItemDay[] };

export type SimParams = {
  mdDiscount: number; // 마감 할인율 (0.5 = 50%)
  mdSellThrough: number; // 마감 할인 상품이 팔리는 비율
  safety: number; // 기존 방식 여유분 (0.15 = 15%)
  errMult: number; // 실제 수요의 흔들림 배수 (예측보다 더 틀리면 > 1)
  sims: number; // 평가 시나리오 수
};

export type Outcome = {
  ordered: number; // 입고 수량
  sold: number; // 정상가 판매 수량
  mdSold: number; // 마감 할인 판매 수량
  wasted: number; // 폐기 수량
  lost: number; // 결품(못 판) 수량
  demand: number;
  revenue: number; // 정상 + 마감 매출
  purchase: number; // 입고 원가
  endStockValue: number; // 기간 끝 재고 원가
  wasteCost: number; // 폐기 원가
  lostMargin: number; // 결품으로 놓친 마진
  profit: number; // revenue - purchase + endStockValue
};

export type ItemResult = {
  item: SimItem;
  z: number; // AI 방식이 고른 분위 수준
  cr: number; // 임계비율 Cu/(Cu+Co)
  tomorrow: { mu: number; base: number; current: number; ai: number };
  current: Outcome;
  ai: Outcome;
};

/* ---------- 난수 (재현 가능) ---------- */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function normal(r: () => number) {
  const u = Math.max(r(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r());
}
function poisson(lam: number, r: () => number) {
  if (lam <= 0) return 0;
  if (lam > 30) return Math.max(0, Math.round(lam + Math.sqrt(lam) * normal(r)));
  const L = Math.exp(-lam);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= r();
  } while (p > L);
  return k - 1;
}

/** 시나리오: [sim][day] 수요(개) */
function scenarios(item: SimItem, n: number, errMult: number, seed: number): number[][] {
  const r = rng(seed);
  const out: number[][] = [];
  for (let s = 0; s < n; s++) {
    const row: number[] = [];
    for (const d of item.days) {
      const sg = d.sigma * errMult;
      const lam = d.mu * Math.exp(sg * normal(r) - (sg * sg) / 2);
      row.push(poisson(lam, r));
    }
    out.push(row);
  }
  return out;
}

const emptyOutcome = (): Outcome => ({
  ordered: 0, sold: 0, mdSold: 0, wasted: 0, lost: 0, demand: 0,
  revenue: 0, purchase: 0, endStockValue: 0, wasteCost: 0, lostMargin: 0, profit: 0,
});

/** 한 시나리오를 주어진 "채움 수준"으로 운영 */
function run(item: SimItem, demand: number[], target: (t: number) => number, p: SimParams, acc: Outcome) {
  const L = Math.max(1, item.shelf);
  // stock[a] = 나이 a 인 재고 (a=0 오늘 입고)
  let stock: number[] = new Array(L).fill(0);
  const mdPrice = item.price * (1 - p.mdDiscount);
  for (let t = 0; t < demand.length; t++) {
    const onHand = stock.reduce((s, x) => s + x, 0);
    const order = Math.max(0, Math.round(target(t) - onHand));
    stock[0] += order;
    acc.ordered += order;
    acc.purchase += order * item.cost;
    // 판매: 오래된 것부터
    let need = demand[t];
    acc.demand += need;
    for (let a = L - 1; a >= 0 && need > 0; a--) {
      const s = Math.min(stock[a], need);
      stock[a] -= s;
      need -= s;
      acc.sold += s;
      acc.revenue += s * item.price;
    }
    acc.lost += need;
    acc.lostMargin += need * (item.price - item.cost);
    // 마지막 판매일 재고: 마감 할인 → 남으면 폐기
    const last = stock[L - 1];
    if (last > 0) {
      const md = Math.floor(last * p.mdSellThrough + 0.5);
      acc.mdSold += md;
      acc.revenue += md * mdPrice;
      acc.wasted += last - md;
      acc.wasteCost += (last - md) * item.cost;
    }
    // 하루 지남
    stock = [0, ...stock.slice(0, L - 1)];
  }
  // 기간 끝 재고: 남은 판매 가능 일수만큼만 가치 인정 (오래된 재고일수록 낮게)
  for (let a = 1; a < L; a++) acc.endStockValue += stock[a] * item.cost * ((L - a) / L);
}

function finish(o: Outcome, n: number): Outcome {
  const r = emptyOutcome();
  for (const k of Object.keys(r) as (keyof Outcome)[]) r[k] = o[k] / n;
  r.profit = r.revenue - r.purchase + r.endStockValue;
  return r;
}

const Z_GRID = Array.from({ length: 21 }, (_, i) => -1.5 + i * 0.2);

/** 예측 분포의 z 분위 수준 (수요 흔들림 + 개수 잡음) */
function level(d: ItemDay, z: number) {
  if (d.mu <= 0) return 0;
  const s = Math.sqrt(d.sigma * d.sigma + 1 / Math.max(d.mu, 1));
  return d.mu * Math.exp(z * s - (s * s) / 2);
}

export function simulateItem(item: SimItem, p: SimParams, seed: number): ItemResult {
  const cu = item.price - item.cost;
  const salvage = item.price * (1 - p.mdDiscount) * p.mdSellThrough;
  const co = Math.max(0, item.cost - salvage);
  const cr = cu / (cu + co || 1);

  // 1) AI 방식의 채움 수준 고르기 — 학습용 시나리오 (예측이 말하는 흔들림 그대로)
  const train = scenarios(item, 160, 1, seed * 7 + 1);
  let bestZ = 0;
  let bestProfit = -Infinity;
  for (const z of Z_GRID) {
    const acc = emptyOutcome();
    for (const dmd of train) run(item, dmd, (t) => level(item.days[t], z), p, acc);
    const prof = acc.revenue - acc.purchase + acc.endStockValue;
    if (prof > bestProfit) {
      bestProfit = prof;
      bestZ = z;
    }
  }

  // 2) 평가 — 두 방식을 같은 시나리오(실제 흔들림 = errMult 배)로
  const test = scenarios(item, p.sims, p.errMult, seed * 7 + 3);
  const cur = emptyOutcome();
  const ai = emptyOutcome();
  for (const dmd of test) {
    run(item, dmd, (t) => item.days[t].base * (1 + p.safety), p, cur);
    run(item, dmd, (t) => level(item.days[t], bestZ), p, ai);
  }
  const d0 = item.days[0];
  return {
    item,
    z: bestZ,
    cr,
    tomorrow: {
      mu: d0.mu,
      base: d0.base,
      current: Math.round(d0.base * (1 + p.safety)),
      ai: Math.round(level(d0, bestZ)),
    },
    current: finish(cur, p.sims),
    ai: finish(ai, p.sims),
  };
}

export function sumOutcomes(list: Outcome[]): Outcome {
  const r = emptyOutcome();
  for (const o of list) for (const k of Object.keys(r) as (keyof Outcome)[]) r[k] += o[k];
  return r;
}
