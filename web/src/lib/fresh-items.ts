/**
 * 신선 품목 가정값 (시뮬레이션용 · 가상)
 *
 * 실제 도입 시에는 고객 POS 품목 마스터(원가·판가)와 판매 이력으로 교체한다.
 * share = 그 대분류 순매출 중 이 품목이 차지하는 비중 (나머지는 추적하지 않는 품목)
 * shelf = 판매 가능 일수 (입고일 포함). 1 = 당일 판매, 2 = 다음 날까지
 * months = 판매하는 달 (없으면 연중)
 */
export type FreshItem = {
  code: string;
  name: string;
  cat: "produce" | "meat" | "seafood" | "deli";
  unit: string;
  cost: number;
  price: number;
  shelf: number;
  share: number;
  months?: number[];
};

export const FRESH_ITEMS: FreshItem[] = [
  // 농산
  { code: "P01", name: "딸기 500g", cat: "produce", unit: "팩", cost: 6000, price: 8900, shelf: 2, share: 0.09, months: [12, 1, 2, 3, 4, 5] },
  { code: "P02", name: "수박", cat: "produce", unit: "통", cost: 14000, price: 19800, shelf: 7, share: 0.1, months: [6, 7, 8] },
  { code: "P03", name: "상추 200g", cat: "produce", unit: "봉", cost: 1200, price: 1980, shelf: 2, share: 0.03 },
  { code: "P04", name: "시금치 1단", cat: "produce", unit: "단", cost: 1500, price: 2480, shelf: 2, share: 0.025 },
  { code: "P05", name: "대파 1단", cat: "produce", unit: "단", cost: 1700, price: 2780, shelf: 4, share: 0.035 },
  { code: "P06", name: "바나나 1송이", cat: "produce", unit: "송이", cost: 2300, price: 3480, shelf: 4, share: 0.05 },
  { code: "P07", name: "배추 1포기", cat: "produce", unit: "포기", cost: 2800, price: 4280, shelf: 5, share: 0.06, months: [10, 11, 12, 1, 2] },
  { code: "P08", name: "오이 3입", cat: "produce", unit: "봉", cost: 1600, price: 2480, shelf: 4, share: 0.025 },
  { code: "P09", name: "사과 4입", cat: "produce", unit: "봉", cost: 7500, price: 10900, shelf: 10, share: 0.06 },
  // 정육
  { code: "M01", name: "돼지 삼겹살 500g", cat: "meat", unit: "팩", cost: 9500, price: 13900, shelf: 3, share: 0.18 },
  { code: "M02", name: "돼지 앞다리 1kg", cat: "meat", unit: "팩", cost: 9000, price: 13900, shelf: 3, share: 0.1 },
  { code: "M03", name: "한우 국거리 300g", cat: "meat", unit: "팩", cost: 13000, price: 18900, shelf: 3, share: 0.12 },
  { code: "M04", name: "생닭 1마리", cat: "meat", unit: "마리", cost: 5200, price: 7980, shelf: 2, share: 0.07 },
  { code: "M05", name: "소 불고기 500g", cat: "meat", unit: "팩", cost: 8800, price: 12900, shelf: 3, share: 0.08 },
  // 수산
  { code: "S01", name: "생물 고등어", cat: "seafood", unit: "손", cost: 2800, price: 4480, shelf: 2, share: 0.12 },
  { code: "S02", name: "생물 오징어", cat: "seafood", unit: "마리", cost: 3500, price: 5480, shelf: 2, share: 0.1 },
  { code: "S03", name: "연어회 200g", cat: "seafood", unit: "팩", cost: 7000, price: 10900, shelf: 1, share: 0.1 },
  { code: "S04", name: "생굴 300g", cat: "seafood", unit: "봉", cost: 5500, price: 8480, shelf: 2, share: 0.08, months: [10, 11, 12, 1, 2, 3] },
  { code: "S05", name: "생물 갈치", cat: "seafood", unit: "마리", cost: 6500, price: 9980, shelf: 2, share: 0.1 },
  // 반찬·즉석
  { code: "D01", name: "김밥", cat: "deli", unit: "줄", cost: 1800, price: 3500, shelf: 1, share: 0.14 },
  { code: "D02", name: "잡채 300g", cat: "deli", unit: "팩", cost: 3200, price: 5980, shelf: 1, share: 0.08 },
  { code: "D03", name: "계란말이", cat: "deli", unit: "팩", cost: 2000, price: 3980, shelf: 1, share: 0.07 },
  { code: "D04", name: "나물 3종", cat: "deli", unit: "팩", cost: 2600, price: 4980, shelf: 2, share: 0.09 },
  { code: "D05", name: "생선구이", cat: "deli", unit: "팩", cost: 3000, price: 5980, shelf: 1, share: 0.06 },
];

export const FRESH_CATS = ["produce", "meat", "seafood", "deli"] as const;

export function itemsForMonth(month: number): FreshItem[] {
  return FRESH_ITEMS.filter((i) => !i.months || i.months.includes(month));
}
