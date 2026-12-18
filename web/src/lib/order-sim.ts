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
  plan: { mu: number; base: number; current: number; ai: number }[]; // 날짜별 아침 진열 목표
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
    plan: item.days.map((d) => ({
      mu: d.mu,
      base: d.base,
      current: Math.round(d.base * (1 + p.safety)),
      ai: Math.round(level(d, bestZ)),
    })),
    current: finish(cur, p.sims),
    ai: finish(ai, p.sims),
  };
}

/* ---------- 마감 세일 (S4) ---------- */

export type Snapshot = {
  onHand: number; // 오후 마감 판단 시점 전체 재고
  expiring: number; // 오늘이 판매 마지막 날인 재고
  eveningDemand: number; // 남은 시간 기대 수요 (개)
};

/**
 * 오늘 오후 재고 재현 — 실제 재고 연동 전까지 쓰는 가상 스냅샷.
 * 기존 방식(평소 판매 × (1+여유분))으로 며칠 운영한 뒤, 오늘 아침 입고 → 오후까지 판매(하루 수요의 soldShare)한 상태.
 * 손님은 신선한 것부터 집는다고 보고(진열 뒤쪽), 오래된 재고가 남기 쉽다.
 */
export function todaySnapshot(item: SimItem, safety: number, seed: number, soldShare = 0.65): Snapshot {
  const r = rng(seed);
  const L = Math.max(1, item.shelf);
  const d0 = item.days[0];
  const target = d0.base * (1 + safety);
  const draw = () => {
    const sg = d0.sigma;
    return poisson(d0.mu * Math.exp(sg * normal(r) - (sg * sg) / 2), r);
  };
  let stock: number[] = new Array(L).fill(0);
  const sell = (need: number, freshFirst: boolean) => {
    const order = freshFirst ? [...Array(L).keys()] : [...Array(L).keys()].reverse();
    for (const a of order) {
      if (need <= 0) break;
      const s = Math.min(stock[a], need);
      stock[a] -= s;
      need -= s;
    }
  };
  // 준비 기간: 유통기한 + 2일
  for (let w = 0; w < L + 2; w++) {
    stock[0] += Math.max(0, Math.round(target - stock.reduce((a, b) => a + b, 0)));
    // 절반은 오래된 것부터(앞쪽 진열), 절반은 신선한 것부터
    const dmd = draw();
    sell(Math.ceil(dmd / 2), false);
    sell(Math.floor(dmd / 2), true);
    stock[L - 1] = 0; // 마감 처리(할인·폐기)
    stock = [0, ...stock.slice(0, L - 1)];
  }
  // 오늘
  stock[0] += Math.max(0, Math.round(target - stock.reduce((a, b) => a + b, 0)));
  const today = draw();
  const soldNow = Math.round(today * soldShare);
  sell(Math.ceil(soldNow / 2), false);
  sell(Math.floor(soldNow / 2), true);
  return {
    onHand: stock.reduce((a, b) => a + b, 0),
    expiring: stock[L - 1],
    eveningDemand: d0.mu * (1 - soldShare),
  };
}

export type MarkdownPlan = {
  discount: number; // 0 = 할인 안 함
  surplus: number; // 할인 안 하면 남을 것으로 보는 수량
  sold: number; // 할인 시 팔릴 마감 상품 수량
  recovered: number; // 할인 안 할 때보다 늘어나는 회수액 (원)
  wasteAvoided: number; // 줄어드는 폐기 원가
};

const DISCOUNTS = [0.2, 0.3, 0.4, 0.5];
export const MD_LIFT = 2.3; // 할인율 1%p 당 남는 상품 추가 판매 비율 (30% → 69%, 40% → 92%)
const SWITCH = 0.5; // 신선 상품 손님 중 할인 상품으로 옮겨가는 비율 × 할인율

/** 마감 할인율 고르기: 할인 안 할 때 대비 회수액이 가장 큰 할인율 */
export function planMarkdown(item: SimItem, s: Snapshot): MarkdownPlan {
  const E = s.expiring;
  const share = s.onHand > 0 ? E / s.onHand : 0;
  const rExp = Math.min(E, s.eveningDemand * share); // 할인 없이 팔릴 마감 상품
  const rFresh = s.eveningDemand - rExp;
  const surplus = Math.max(0, E - rExp);
  const base = rExp * item.price;
  let best: MarkdownPlan = { discount: 0, surplus, sold: rExp, recovered: 0, wasteAvoided: 0 };
  for (const d of DISCOUNTS) {
    const canni = rFresh * d * SWITCH;
    const sold = Math.min(E, rExp + surplus * Math.min(1, MD_LIFT * d) + canni);
    // 할인 상품으로 옮겨간 손님은 원래 신선 상품을 정가에 샀을 손님 → 그 매출은 빠짐
    const value = sold * item.price * (1 - d) - canni * item.price;
    const gain = value - base;
    if (gain > best.recovered) {
      best = { discount: d, surplus, sold, recovered: gain, wasteAvoided: (sold - rExp) * item.cost };
    }
  }
  return best;
}

export function sumOutcomes(list: Outcome[]): Outcome {
  const r = emptyOutcome();
  for (const o of list) for (const k of Object.keys(r) as (keyof Outcome)[]) r[k] += o[k];
  return r;
}
