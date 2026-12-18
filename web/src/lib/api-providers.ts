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
};

export const PROVIDERS: Provider[] = [
  {
    id: "data_go_kr",
    title: "공공데이터포털 (data.go.kr)",
    desc: "일반 인증키 하나로 여러 서비스를 씁니다. 서비스마다 활용신청이 따로 필요하며, 연결 시험에서 서비스별 상태를 보여 줍니다. 마이페이지의 ‘일반 인증키 (Decoding)’ 값을 넣어 주세요.",
    applyUrl: "https://www.data.go.kr",
    applyLabel: "공공데이터포털",
    usedBy: ["날씨 분석·수요 예측 (기상청 관측·예보)", "상권 (상가정보·아파트 실거래가)"],
    names: ["DATA_GO_KR_KEY"],
  },
  {
    id: "sgis",
    title: "통계청 SGIS",
    desc: "행정동 인구·연령·가구 통계 (총조사). 개발지원센터 > 인증키 신청에서 받은 서비스 ID와 보안 Key.",
    applyUrl: "https://sgis.mods.go.kr/developer/",
    applyLabel: "SGIS 개발지원센터",
    usedBy: ["상권 (인구·연령·1인 가구)"],
    names: ["SGIS_SERVICE_ID", "SGIS_SECRET_KEY"],
  },
  {
    id: "kamis",
    title: "KAMIS 농산물유통정보",
    desc: "농축수산물 일별 소매 시세. Open-API 신청 후 발급되는 인증키(cert_key)와 요청자 ID(cert_id).",
    applyUrl: "https://www.kamis.or.kr/customer/reference/openapi_list.do",
    applyLabel: "KAMIS Open-API",
    usedBy: ["상권·시세 (신선 품목 시세·평년 대비)"],
    names: ["KAMIS_CERT_KEY", "KAMIS_CERT_ID"],
    note: "개인 신청 접수 중 — 발급되면 여기에 입력하고 연결 시험을 눌러 주세요. 개인 발급이 안 되면 공공데이터포털의 KAMIS 가격 API로 대체합니다.",
  },
  {
    id: "gemini",
    title: "Google Gemini (LLM)",
    desc: "알림 문구 다듬기·설명 문장 등 LLM 기능용 (선택). Google AI Studio에서 발급한 API 키. 연결 시험 후 사용할 모델을 고릅니다.",
    applyUrl: "https://aistudio.google.com/apikey",
    applyLabel: "Google AI Studio",
    usedBy: ["(예정) 점장 알림 문구·예측 설명"],
    names: ["GEMINI_API_KEY", "GEMINI_MODEL"],
  },
];

export const SETTING_NAMES = PROVIDERS.flatMap((p) => p.names);
