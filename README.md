# E플러스마트 BI — 1단계 (자금·정산·원가)

3개 지점(평내·광주·퇴계원) + 본사의 통장·카드·홈택스·POS 요약 데이터를 통합해
대표이사·경리용 자금 대시보드를 만드는 프로젝트입니다. DB는 **Supabase(호스팅, 월 구독)** 를 사용합니다.

> 현재 데이터는 모두 **가상(DEMO)** 입니다. 계좌번호(`999-`), 사업자번호(`000-`), 상호·인명은 실존하지 않습니다.
> 날씨·인구·소득 등 외부 데이터는 2단계에서 추가합니다.

## 폴더 구조

```
docs/01_1단계_분석보고서.md        기술스택·역할분리·차트 설계 분석
supabase/migrations/               DB 스키마(…01), 권한/RLS(…02), ETL 함수·집계 뷰(…03), 경리 화면 뷰(…04), 경영용 뷰 보호(…05)
supabase/apply_all.sql             01~03 합본 — 새 프로젝트에서 SQL Editor 로 실행 후 …04, …05 를 이어서 실행
generator/                         가상 데이터 생성기 (masters.py: 기준정보, generate.py: 생성, validate.py: 검증)
data/demo/*.csv                    생성된 적재용 데이터 (18개 테이블)
data/demo/_truth/                  정답지 (거래별 실제 분류·이상 여부) — DB에 올리지 않음
scripts/load_supabase_rest.py      CSV 적재 (service_role 키 + REST)  ← 현재 사용
scripts/load_supabase.py           CSV 적재 (DB 연결 문자열 + COPY, 스키마 적용 포함) — 대안
scripts/run_etl.py                 ETL 실행 + 경보 요약
scripts/set_role.py                로그인 계정에 역할 지정 (예: owner 대표이사)
scripts/fetch_weather.py           기상청 ASOS 일자료(서울 108) 수집 → data/demo/weather_daily.csv (+ --upload: DB 반영)
scripts/fetch_forecast.py          기상청 단기·중기 예보 수집 → weather_forecast
scripts/fetch_area.py              상가정보·SGIS 인구·가구·아파트 실거래가 → web/src/data/area.json (월 1회, 결과 커밋)
scripts/fetch_prices.py            KAMIS 소매 시세 → DB market_prices (매일 아침 자동, --json 이면 대체용 JSON도)
scripts/apikeys.py                 Open API 키 읽기 (설정 > API 설정 DB Vault 우선, 없으면 .env)
scripts/push_api_keys.py           (1회) .env 의 Open API 키를 DB Vault 로 옮기기 (--apply)
scripts/run_forecast.py            대분류 수요예측(백테스트 포함) → demand_forecast · forecast_accuracy
.github/workflows/daily-forecast.yml  매일 06:40 KST 위 세 스크립트 자동 실행 (main 브랜치, 저장소 Secrets 필요)
web/                               Next.js 웹 앱 — / 경영 대시보드, /finance 경리 업무, /store 지점 현황
```

## 실행 방법

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python generator/generate.py          # 가상 데이터 생성 (SEED 고정, 1초 내외)
.venv/bin/python generator/validate.py          # 정합성·현실성 검증
```

Supabase 반영 (`.env`: `SUPABASE_URL`, `SUPABASE_service_role`):

1. 대시보드 SQL Editor 에서 마이그레이션 실행: 새 프로젝트는 `supabase/apply_all.sql`(001~003) → 2단계 적재·ETL → `004`~`019` 순서대로
   (014·015 는 적재된 데이터의 최대 id 를 보고 번호를 정하므로 반드시 적재 뒤에 실행)
   - 017: 대시보드·경리 집계를 미리 계산해 두고, 원본이 바뀌면 Supabase Cron 이 10초마다 확인해 다시 계산
   - 018: 실제 날씨 테이블 `weather_daily` (기상청 ASOS). 적재 후 `scripts/fetch_weather.py --upload`. 가상 매출은 생성기가 이 실제 날씨를 따라 만듦
   - 020: Open API 키 설정(api_settings + Supabase Vault). 실행 후 `scripts/push_api_keys.py --apply` 로 .env 키를 옮기거나 화면에서 입력
   - 021: KAMIS 시세 market_prices (수집일별 스냅숏, 매일 아침 daily-forecast 워크플로가 저장)
   - 022: 지점명 호평점 → 광주점 (코드 HP 유지, 텍스트 열 일괄 치환)
   - 019: 날씨 예보·수요예측 결과 테이블. 적재 후 `scripts/fetch_forecast.py` → `scripts/run_forecast.py`
2. 데이터 적재 → ETL
```bash
.venv/bin/python scripts/load_supabase_rest.py          # 최초 적재 (--reload: 삭제 후 재적재)
.venv/bin/python scripts/run_etl.py                     # 내부이체 매칭 + 자동분류 + 경보 출력
```

## 데이터 개요 (2025-01-01 ~ 2026-12-15, 24개월)

| 테이블 | 행 수 | 내용 |
|---|---:|---|
| bank_transactions | 약 21,000 | 9개 계좌 입출금 (적요·거래처·잔액). 분류 컬럼은 비어 있음 → ETL·경리가 채움 |
| card_approvals / card_settlements | 약 17,000 | 일자·카드사별 승인, 2~3영업일 후 입금(수수료 차감) |
| tax_invoices | 약 9,500 | 매입처 17곳 세금계산서(과세)·계산서(면세 농·축·수산) |
| pos_daily_payment / pos_daily_category | 2,130 / 12,780 | 일별 결제수단(카드·현금·지역화폐·배달앱), 대분류 6종 |
| promotions | – | 격주 주말특가·명절 기획전 (할인율·전단비) |
| 기준정보 | – | 지점, 계좌(기초잔액·경보선), 매입처, 카드 수수료 계약, 고정비, 자동분류 규칙, 공휴일 |

**가정 (검증 결과)**: 연매출 평내 51.7억 / 광주 34.9억 / 퇴계원 26.7억, 원가율 약 74%(퇴계원 76%),
인건비율 11%, 평균 카드수수료 1.81%(퇴계원은 30억 이하 우대 1.45%), 연 영업현금흐름 약 3.7억.
자금 흐름: 매출계좌 → (화·금 집금) → 본사 통합자금 → (전일 17시 충당) → 매입결제·급여·세금 계좌.

### 탐지 기능 시연용 이상 시나리오 (`demo_anomalies`)

| # | 유형 | 내용 |
|---|---|---|
| 1 | 카드 입금 누락 | 광주점 삼성카드 2026-09-14 승인분 미입금 |
| 2 | 수수료 과다 | 퇴계원점 현대카드 2026-06부터 1.75% (계약 1.45%) |
| 3 | 현금 시재 부족 | 퇴계원점 2026-08-03~23 시재입금이 POS 현금의 약 85% |
| 4 | 배달앱 정산 지연 | 평내점 배민 10/5~11 주간분 2주 지연 |
| 5 | 이중 지급 | 평내점 (주)동서식품유통 2026-07-10 동일 금액 2회 출금 |
| 6 | 자금 경색 | 대출원금 상환 + 설비 8,500만 + 설 매입 → 2026-02 본사 잔액 1.2억(경보선 2억) → 2/26 재대출 |
| 7 | 비정상 지출 | 퇴계원점 9월 전기요금 약 1.8배 |

자동분류 규칙만으로 거래의 약 97.7%가 분류되고(적중률 100%), 나머지 약 490건(개인 명의 매입처, 모호한 이체, 설비 대금)은 경리 화면의 **미분류 큐**로 넘어갑니다.

## ETL · 집계 뷰 (`…03_etl_views.sql`)

`run_etl(p_reset)` — 내부이체 짝 매칭 → 분류 규칙 적용. 수동 분류(manual)는 보존. 대표·경리·분석가·service_role 만 실행 가능.
모든 뷰는 `security_invoker` 로 조회자의 RLS 가 그대로 적용됩니다.

| 뷰 | 화면 | 내용 |
|---|---|---|
| v_kpi_summary | 대표 | 기준일 잔액·당월 매출(전년/전월 동기)·순현금흐름·예측 최저잔액·경보 수 |
| v_daily_balance | 대표 | 계좌별 일말 잔액(빈 날 채움), 일별 외부 입출금 |
| v_cash_forecast_weekly | 대표 | 13주 잔액 예측 (전년 동주 × 최근 12주 성장률, 차입·설비 제외) |
| v_monthly_pnl_store | 대표 | 지점 월 손익 (인건비·본사비 매출비중 배부, 부가세 포함 현금 기준) |
| v_monthly_cashflow / v_monthly_vendor_cost / v_monthly_category_sales / v_daily_sales | 대표 | 계정별 현금흐름, 매입처 원가, 대분류 매출, 일매출(364일 전 비교) |
| v_card_reconciliation / v_card_deposit_match | 경리 | 카드 승인↔정산 상태, 정산↔통장 입금 |
| v_receipt_reconciliation | 경리 | 현금·지역화폐·배달앱 예상 입금 vs 실입금 (주) |
| v_unclassified_queue / v_duplicate_payments / v_fixed_cost_check | 경리 | 미분류 큐, 중복 지급, 고정비 급증 |
| v_alerts | 공통 | 위 탐지 결과 통합 경보 피드 |

**검증 결과 (2026-12-16, 실 DB)**: 분류 정확도 99.995%(오분류 1건: 포스뱅크 POS 교체 대금이 유지보수 규칙에 걸림 — 수동 수정 시연용),
내부이체 1,244쌍 100% 매칭, 이상 시나리오 7건 모두 경보 발생·오탐 0건, 카드 정산↔통장 불일치 0건.
지점 영업이익률(2026): 평내 4.6% · 광주 3.6% · 퇴계원 0.4%(2025년 1.5%에서 하락).

## 웹 앱 (`web/`)

```bash
npm --prefix web install
npm --prefix web run dev        # http://localhost:3000  (web/.env.local: NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY)
```

- 웹 앱은 anon(publishable) 키 + 로그인 사용자 권한으로만 조회·수정합니다. service_role 키는 쓰지 않습니다.
- `/` 경영 대시보드: 잔액·13주 예측, 월 현금흐름 워터폴, 지점 실적·이익률, 매입 비중, 일매출 캘린더, 경보
- `/forecast` 수요 예측 (`…19` 필요): 지점·대분류별 향후 7~14일 예측 매출과 80% 범위, 예보 날씨 띠, 기준(최근 4주 같은 요일) 대비, 백테스트 정확도
- `/ordering` 신선 발주 시뮬레이터 (DB 추가 없음, `/forecast` 결과 사용): 신선 품목 가정값으로 기존 발주(최근 4주 + 여유분) vs AI 발주(예측 분포 + 마진·폐기 손익)를 같은 수요 시나리오에서 비교, 내일 발주표·폐기·결품·이익
- `/markdown` 마감 세일·알림 (DB 추가 없음): 오늘 마감 세일 후보·권장 할인율, 날씨·급여일 행사 제안, 점장 알림톡 미리보기 (실제 발송은 카카오 비즈니스 채널 연결 후)
- `/admin/settings` API 설정 (경영관리 전용, `…20` 필요): 공공데이터포털·SGIS·KAMIS·Gemini 키 입력(암호화 저장, 끝 4자리만 표시)·연결 시험(공공데이터포털은 서비스별 활용신청 상태)·Gemini 모델 선택
- `/area` 상권·시세 (DB 추가 없음, JSON): 지점 반경 1km 경쟁 점포 배치도(상가정보 실제), 3개 지점 비교, MD 가설, SGIS 인구·연령·1인 가구, 아파트 시세·KAMIS 시세(키 승인 후 표시)
- `/weather` 날씨 분석 (경영진 전체·지점, 점장 본인 지점, `…18` 필요): 실제 날씨 × (가상) POS 매출 — 강수·기온 구간별 평소 대비 매출, 기온×매출 산점도, 대분류별 날씨 민감도, 최근 6주 날씨 달력. 분석 [docs/05_수요예측_시뮬레이션_분석.md](docs/05_수요예측_시뮬레이션_분석.md)
- `/upload` 데이터 업로드 (경영관리·경리, `…09` 필요): 은행 거래내역 .xlsx/.xls/.csv → 열 자동 인식·잔액 연속성·중복 검사 → 미리보기 → 반영(+ETL 자동) · 원본 Storage 보관 · 업로드 단위 되돌리기. 사용법 [docs/03_데이터업로드_가이드.md](docs/03_데이터업로드_가이드.md), 시험 파일 `data/samples/` (`web/scripts/make-bank-samples.mts`)
  - POS 매출 탭 (`…10` 필요): 지점별 결제수단별·대분류별 일 매출 .xlsx/.csv → 종류 자동 판단·합계 검사·지점 대조 → 신규/값 변경/같음 미리보기 → 반영(변경 전 값 보관, 되돌리면 복원). 시험 파일 `web/scripts/make-pos-samples.mts`
  - 카드 승인·정산 탭 (`…11` 필요): 승인내역(집계/건별 자동 합산)·정산(입금)내역 → POS 카드매출·승인내역·계약 수수료율 대조 → 신규/변경/같음 → 반영(이전 값 보관·복원). 시험 파일 `web/scripts/make-card-samples.mts`. POS·카드·세금계산서 화면은 `components/upload/StoreFileUpload.tsx` 공용
  - 세금계산서 탭 (`…12` 필요): 홈택스 목록조회 엑셀(세금계산서·계산서) → 지점 사업자번호로 매입/매출, 공급자 사업자번호로 매입처 연결 → 승인번호 기준 신규만 추가(덮어쓰기 없음). 시험 파일 `web/scripts/make-tax-samples.mts`
- `/reconcile` 대사 업무 (경영관리·경리·분석가, `…13` 필요): 카드 정산·카드 입금·현금/지역화폐/배달·매입 대금(세금계산서↔출금, `v_vendor_payment_match`)·중복 지급·고정비 예외를 `v_recon_items` 한 목록으로 → 상태(처리 중/해결/예외 인정)·메모를 `set_recon_status` 로 기록, 이력 `recon_item_log`. 사용법 [docs/04_대사업무_가이드.md](docs/04_대사업무_가이드.md)
- `/vendors` 매입처 관리 (보기: 경영관리·경리·분석가, 등록·수정: 경영관리·경리, `…14` 필요): 미등록 거래처 후보(`v_vendor_candidates`, 매입처 없는 매입 세금계산서) → `save_vendor` 로 등록·수정 시 사업자번호로 세금계산서 즉시 연결 + 통장 표시명 출금 분류 규칙 생성·ETL, `set_vendor_active` 로 사용 중지(규칙만 정지), 실적 `v_vendor_overview`, 이력 `vendor_admin_log`. 사용법 docs/03 12장
- `/fixed-costs` 고정비 관리 (매입처와 같은 메뉴 「매입처·고정비」 탭, `…15` 필요): 반복 출금 후보(`v_fixed_cost_candidates`) → `save_fixed_cost`(계좌+적요명 중복 금지, 규칙 없으면 생성·ETL, 계정 변경 시 규칙·출금 계정 동기화), `set_fixed_cost_active`(해지 → `v_payment_schedule` 에서 제외, 점검 이력 유지), 이력 `fixed_cost_admin_log`. 사용법 docs/03 13장
- `/admin/users` 사용자 관리 (경영관리 전용, `…06` 필요): 등록·역할/지점 변경·사용 중지·변경 이력
- `/finance` 경리 업무 (`…04_finance_views.sql` 필요):

| 영역 | 뷰 | 내용 |
|---|---|---|
| 미분류 거래 분류 | v_unclassified_groups | 거래처 단위로 묶어 한 번에 분류, 추천(과거 수동 분류 → 매입처 통장표시명), 규칙 저장 |
| 거래 검색·개별 재분류 | v_bank_tx | 검색어·기간·분류·방향·금액으로 찾아 한 건씩 수정(수동, ETL 재실행에도 유지). 내부이체 매칭 거래는 잠금 |
| 카드 대사·수수료율 | v_card_fee_monthly, v_card_reconciliation | 지점×카드사 상태, 예외 목록, 실제 vs 계약 수수료율 |
| POS ↔ 통장 입금 | v_receipt_reconciliation | 현금·지역화폐·배달앱 주간 차이율 (허용 ±5%) |
| 지급 일정 | v_payment_schedule | 향후 30일: 매입 대금(계산서 기준 확정) + 고정비·급여(최근 실적 기준 예상) |
| 고정비 점검 | v_fixed_cost_check | 항목 × 12개월, 전년 동월 1.5배 초과 표시 |
| 내부이체 | v_transfer_flow | 월별 출금계좌 → 입금계좌 생키 |

- `/store` 지점 현황: 점장은 본인 지점 고정(로그인 시 자동 이동, `?store=` 무시), 대표·경리·분석가는 지점 선택.
  기준일·8주 일매출(전년 같은 요일), 대분류 이번 달 vs 전년, 월 추이, 결제수단 비중, 행사 효과(같은 요일 기준), 카드 정산 상태.
  통장·매입·손익 테이블은 조회하지 않음.

## 역할·권한 (RLS)

| 역할 | 열람 | 수정 |
|---|---|---|
| owner 경영관리 | 전체 | 사용자 관리 |
| finance 경리 / consultant 분석가 | 자금·정산·원가 전체 | 거래 분류, 분류 규칙 |
| store_manager 지점장 | 본인 지점 POS·카드정산 | – |
| marketing / md (2단계) | 전 지점 POS·행사 | 행사(marketing) |

**경영용 뷰 보호 (`…05`)**: 뷰에는 RLS 가 없어서, 점장·마케팅이 조회하면 POS 만으로 계산된 틀린 결과
(영업이익 = 매출, 가짜 입금 부족 경보)가 나왔습니다. 경영·경리용 뷰 17개의 원본을 `private` 스키마(API 비공개)로 옮기고,
public 에는 대표·경리·분석가(+ service_role·postgres)에게만 행을 돌려주는 같은 이름의 뷰를 두었습니다.
점장 화면용 뷰(일매출·대분류 매출·카드 대사·영업일 달력)는 그대로 공용입니다.
점장 계정 검증(2026-12-16): 통장·계좌·세금계산서·매입처·수수료 계약·다른 지점 0건, 보호 뷰 17개 0건, 분류 수정·본인 역할 변경 0건.

**사용자 관리·인증번호 로그인 (`…06_user_admin.sql`)**: 비밀번호 없이, 경영관리(owner)가 `/admin/users` 에서
등록한 이메일만 메일 인증번호(OTP)로 로그인합니다. 명부(`app_users`) → `profiles` 자동 동기화, 미등록 이메일은
Auth Hook(`hook_before_user_created`)이 계정 생성을 거부, 사용 중지 시 `private.user_role()` 이 null → 전 데이터 0건,
변경 이력은 `user_admin_log`. `…07_first_login_confirm.sql`: 등록 이메일은 계정 생성 즉시 확인 처리 + 비밀번호 비움 → 첫 사용자도 재발송부터 인증번호 메일(Magic Link 템플릿). `…08_block_unregistered.sql`: 명부에 없는 이메일은 DB 트리거가 auth 계정 생성 자체를 거부(Hook 설정과 무관한 2중 차단). 설정 절차(Hook 연결·메일 템플릿·Gmail SMTP·발송 한도)는
[docs/02_사용자관리_로그인_설정가이드.md](docs/02_사용자관리_로그인_설정가이드.md) 참고.
명령행 등록: `scripts/set_role.py <email> <role> "<표시명>" [지점]` (명부에 등록).
