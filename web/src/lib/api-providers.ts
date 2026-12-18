/** 설정 > API 설정 화면의 제공처 목록 (키 값 없음 — 브라우저에 보내도 되는 정보만) */
export type ProviderId = "data_go_kr" | "sgis" | "kamis" | "gemini";

export type Provider = {
  id: ProviderId;
  title: string;
  desc: string;
  applyUrl: string;
  applyLabel: string;
  usedBy: string[];
  names: string[]; // api_settings.name
  note?: string;
  /** 고객 계정으로 바꿀 때 새로 신청·승인받아야 하는 항목 (헷갈리지 않도록 정확한 이름) */
  requirements: Requirement[];
};

export type Requirement = {
  name: string; // 신청 화면에 보이는 정확한 이름
  url?: string;
  api?: string; // 호출하는 API 경로 (비슷한 이름의 다른 서비스와 구분)
  usedFor: string;
  check?: string; // 연결 시험 결과의 서비스 이름 (상태 표시용)
  caution?: string;
};

const dg = (id: string) => `https://www.data.go.kr/data/${id}/openapi.do`;

export const PROVIDERS: Provider[] = [
  {
    id: "data_go_kr",
    title: "공공데이터포털 (data.go.kr)",
    desc: "일반 인증키 하나로 여러 서비스를 씁니다. 서비스마다 활용신청이 따로 필요하며, 연결 시험에서 서비스별 상태를 보여 줍니다. 마이페이지의 ‘일반 인증키 (Decoding)’ 값을 넣어 주세요.",
    applyUrl: "https://www.data.go.kr",
    applyLabel: "공공데이터포털",
    usedBy: ["날씨 분석·수요 예측 (기상청 관측·예보)", "상권 (상가정보·아파트 실거래가)"],
    names: ["DATA_GO_KR_KEY"],
    requirements: [
      { name: "기상청_지상(종관, ASOS) 일자료 조회서비스", url: dg("15059093"), api: "1360000/AsosDalyInfoService", usedFor: "날씨 분석 · 예측 모델 학습 (과거 관측)", check: "기상청 ASOS 일자료 (관측 날씨)" },
      { name: "기상청_단기예보 조회서비스", url: dg("15084084"), api: "1360000/VilageFcstInfoService_2.0", usedFor: "수요 예측 — 오늘~3일 뒤 날씨", check: "기상청 단기예보" },
      { name: "기상청_중기예보 조회서비스", url: dg("15059468"), api: "1360000/MidFcstInfoService", usedFor: "수요 예측 — 4~10일 뒤 날씨", check: "기상청 중기예보" },
      { name: "소상공인시장진흥공단_상가(상권)정보_API", url: dg("15012005"), api: "B553077/api/open/sdsc2", usedFor: "상권 — 경쟁 점포", check: "소상공인 상가(상권)정보" },
      {
        name: "국토교통부_아파트 매매 실거래가 상세 자료",
        url: dg("15126468"),
        api: "1613000/RTMSDataSvcAptTradeDev",
        usedFor: "상권 — 아파트 시세 (소득 수준 대용)",
        check: "국토교통부 아파트 매매 실거래가 (상세)",
        caution: "‘상세 자료’로 신청 — 이름이 비슷한 ‘아파트 매매 실거래가 자료’(기본)와 다른 서비스입니다.",
      },
    ],
  },
  {
    id: "sgis",
    title: "통계청 SGIS",
    desc: "행정동 인구·연령·가구 통계 (총조사). 개발지원센터 > 인증키 신청에서 받은 서비스 ID와 보안 Key.",
    applyUrl: "https://sgis.mods.go.kr/developer/",
    applyLabel: "SGIS 개발지원센터",
    usedBy: ["상권 (인구·연령·1인 가구)"],
    names: ["SGIS_SERVICE_ID", "SGIS_SECRET_KEY"],
    requirements: [
      { name: "SGIS 개발지원센터 회원가입 → 인증키 신청 (서비스 ID·보안 Key)", url: "https://sgis.mods.go.kr/developer/", usedFor: "상권 — 인구·연령·가구 (서비스별 승인은 없음)" },
    ],
  },
  {
    id: "kamis",
    title: "KAMIS 농산물유통정보",
    desc: "농축수산물 일별 소매 시세. Open-API 신청 후 발급되는 인증키(cert_key)와 요청자 ID(cert_id).",
    applyUrl: "https://www.kamis.or.kr/customer/reference/openapi_list.do",
    applyLabel: "KAMIS Open-API",
    usedBy: ["상권·시세 (신선 품목 시세·평년 대비)"],
    names: ["KAMIS_CERT_KEY", "KAMIS_CERT_ID"],
    requirements: [
      { name: "KAMIS Open-API 이용 신청 → 인증키(cert_key) 발급 · cert_id 는 신청한 회원 아이디", url: "https://www.kamis.or.kr/customer/reference/openapi_list.do", usedFor: "상권·시세 — 신선 품목 소매가", caution: "법인(고객사) 명의 신청 권장" },
    ],
    note: "요청자 ID(cert_id)는 따로 발급되지 않습니다 — Open-API를 신청한 KAMIS 회원 아이디를 넣어 주세요 (비어 있으면 인증 오류 900). KAMIS 서버는 가끔 HTTP 500을 내므로 시험이 실패하면 한 번 더 눌러 보세요.",
  },
  {
    id: "gemini",
    title: "Google Gemini (LLM)",
    desc: "알림 문구 다듬기·설명 문장 등 LLM 기능용 (선택). Google AI Studio에서 발급한 API 키. 연결 시험 후 사용할 모델을 고릅니다.",
    applyUrl: "https://aistudio.google.com/apikey",
    applyLabel: "Google AI Studio",
    usedBy: ["(예정) 점장 알림 문구·예측 설명"],
    names: ["GEMINI_API_KEY", "GEMINI_MODEL"],
    requirements: [
      { name: "Google AI Studio API 키 (고객 Google 계정)", url: "https://aistudio.google.com/apikey", usedFor: "(예정) 알림 문구·설명", caution: "운영 사용 시 결제 계정 연결 — 무료 등급은 입력 내용이 모델 개선에 쓰일 수 있습니다." },
    ],
  },
];

export const SETTING_NAMES = PROVIDERS.flatMap((p) => p.names);
