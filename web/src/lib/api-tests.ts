import "server-only";
import type { ProviderId } from "@/lib/api-providers";

/** 연결 시험 — 서버에서만 실행. 키 값은 응답·로그에 넣지 않는다. */
export type ServiceCheck = { service: string; ok: boolean; msg: string };
export type TestResult = { ok: boolean; msg: string; services?: ServiceCheck[]; models?: string[] };

const TIMEOUT = 15000;
const kst = (offsetDays = 0) => {
  const d = new Date(Date.now() + 9 * 3600e3 + offsetDays * 86400e3);
  return d.toISOString().slice(0, 10).replaceAll("-", "");
};

async function getText(url: string, init?: RequestInit): Promise<{ status: number; body: string }> {
  // 일시적인 네트워크 끊김(TypeError: fetch failed)은 한 번 더 시도
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT), cache: "no-store" });
      return { status: r.status, body: await r.text() };
    } catch (e) {
      if (i >= 1 || !(e instanceof TypeError)) throw e;
      await new Promise((res) => setTimeout(res, 800));
    }
  }
}

function netError(e: unknown): string {
  if (!(e instanceof Error)) return "연결 실패";
  if (e.name === "TimeoutError") return "응답 시간 초과";
  const cause = (e as Error & { cause?: { code?: string } }).cause?.code;
  return `연결 실패${cause ? ` (${cause})` : ""}`;
}

function scrub(s: string, secrets: string[]) {
  let out = s;
  for (const k of secrets) if (k) out = out.split(k).join("***").split(encodeURIComponent(k)).join("***");
  return out.replace(/\s+/g, " ").slice(0, 160);
}

async function dataGoKr(key: string): Promise<TestResult> {
  const ym = kst(-35).slice(0, 6);
  const svc: { service: string; url: string; params: Record<string, string> }[] = [
    {
      service: "기상청 ASOS 일자료 (관측 날씨)",
      url: "https://apis.data.go.kr/1360000/AsosDalyInfoService/getWthrDataList",
      params: { dataType: "JSON", dataCd: "ASOS", dateCd: "DAY", startDt: kst(-2), endDt: kst(-2), stnIds: "108", numOfRows: "1", pageNo: "1" },
    },
    {
      service: "기상청 단기예보",
      url: "https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0/getVilageFcst",
      params: { dataType: "JSON", base_date: kst(), base_time: "0500", nx: "64", ny: "128", numOfRows: "1", pageNo: "1" },
    },
    {
      service: "기상청 중기예보",
      url: "https://apis.data.go.kr/1360000/MidFcstInfoService/getMidTa",
      params: { dataType: "JSON", regId: "11B10101", tmFc: kst(-1) + "0600", numOfRows: "1", pageNo: "1" },
    },
    {
      service: "소상공인 상가(상권)정보",
      url: "https://apis.data.go.kr/B553077/api/open/sdsc2/baroApi",
      params: { resId: "dong", catId: "admi", ctprvnCd: "41", signguCd: "41360", type: "json" },
    },
    {
      service: "국토교통부 아파트 매매 실거래가 (상세)",
      url: "https://apis.data.go.kr/1613000/RTMSDataSvcAptTradeDev/getRTMSDataSvcAptTradeDev",
      params: { LAWD_CD: "41360", DEAL_YMD: ym, numOfRows: "1", pageNo: "1" },
    },
  ];
  const services = await Promise.all(
    svc.map(async (s): Promise<ServiceCheck> => {
      try {
        const q = new URLSearchParams({ serviceKey: key, ...s.params });
        const { status, body } = await getText(`${s.url}?${q}`);
        if (/NOT_REGISTERED|등록되지 않은/.test(body)) return { service: s.service, ok: false, msg: "활용신청 필요 (또는 승인 반영 전)" };
        if (/SERVICE_KEY|인증|LIMITED/.test(body) && status >= 400) return { service: s.service, ok: false, msg: scrub(body, [key]) };
        const code = body.match(/"?resultCode"?\s*[:>]\s*"?(\d+)/)?.[1];
        if (status === 200 && (!code || code === "00" || code === "000" || code === "03")) return { service: s.service, ok: true, msg: "정상" };
        return { service: s.service, ok: false, msg: `HTTP ${status} ${code ? `코드 ${code}` : ""} ${scrub(body, [key])}` };
      } catch (e) {
        return { service: s.service, ok: false, msg: netError(e) };
      }
    }),
  );
  const okN = services.filter((s) => s.ok).length;
  return { ok: okN > 0, msg: `${services.length}개 서비스 중 ${okN}개 사용 가능`, services };
}

async function sgis(id: string, secret: string): Promise<TestResult> {
  const q = new URLSearchParams({ consumer_key: id, consumer_secret: secret });
  const { body } = await getText(`https://sgisapi.kostat.go.kr/OpenAPI3/auth/authentication.json?${q}`);
  const d = JSON.parse(body);
  if (String(d.errCd) === "0" && d.result?.accessToken) return { ok: true, msg: "인증 성공" };
  return { ok: false, msg: `인증 실패: ${scrub(String(d.errMsg ?? body), [id, secret])}` };
}

async function kamis(key: string, id: string): Promise<TestResult> {
  const q = new URLSearchParams({
    action: "dailyPriceByCategoryList", p_product_cls_code: "01", p_item_category_code: "200",
    p_convert_kg_yn: "N", p_cert_key: key, p_cert_id: id, p_returntype: "json",
    p_country_code: "1101", p_regday: `${kst(-1).slice(0, 4)}-${kst(-1).slice(4, 6)}-${kst(-1).slice(6)}`, // 조사일 필수 (빠지면 오류 200)
  });
  // KAMIS 게이트웨이가 요청의 30~40%에 HTTP 500 을 내므로 최대 5번
  let body = "";
  let status = 0;
  for (let i = 0; i < 5; i++) {
    const r = await getText(`https://www.kamis.or.kr/service/price/xml.do?${q}`);
    ({ body, status } = r);
    if (status < 500) break;
    await new Promise((res) => setTimeout(res, 1000 + i * 500));
  }
  if (status >= 500) return { ok: false, msg: `KAMIS 서버 일시 오류 (HTTP ${status}, 5회 시도) — 키 문제 아님, 잠시 후 다시 시험해 주세요` };
  let code = "";
  try {
    const d = JSON.parse(body);
    const data = d.data;
    code = Array.isArray(data) ? String(data[0] ?? "") : String(data?.error_code ?? "");
  } catch {
    return { ok: false, msg: `응답 해석 실패: ${scrub(body, [key, id])}` };
  }
  if (code === "000" || code === "001") return { ok: true, msg: code === "000" ? "인증 성공 · 시세 조회 가능" : "인증 성공 (오늘 자료 없음)" };
  if (code === "900") return { ok: false, msg: "인증 실패 (900) — 인증키·ID 확인 또는 승인 대기" };
  if (code === "200") return { ok: false, msg: "요청 값 오류 (200)" };
  return { ok: false, msg: `오류 코드 ${code || "?"} — KAMIS 서버 일시 오류일 수 있어 다시 시험해 보세요` };
}

async function gemini(key: string, model: string | null): Promise<TestResult> {
  const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", {
    headers: { "x-goog-api-key": key },
    signal: AbortSignal.timeout(TIMEOUT),
    cache: "no-store",
  });
  const body = await r.text();
  if (!r.ok) {
    let m = "";
    try { m = JSON.parse(body)?.error?.message ?? ""; } catch {}
    return { ok: false, msg: `HTTP ${r.status} ${scrub(m || body, [key])}` };
  }
  const d = JSON.parse(body) as { models?: { name: string; supportedGenerationMethods?: string[] }[] };
  const models = (d.models ?? [])
    .filter((m) => m.supportedGenerationMethods?.includes("generateContent"))
    .map((m) => m.name.replace(/^models\//, ""))
    .filter((n) => n.startsWith("gemini"))
    .sort();
  if (model && !models.includes(model)) return { ok: false, msg: `키는 정상이지만 선택한 모델 ${model} 을(를) 쓸 수 없습니다`, models };
  return { ok: true, msg: `인증 성공 · 사용 가능한 모델 ${models.length}개${model ? ` · 선택 모델 ${model}` : " · 모델을 골라 주세요"}`, models };
}

export async function runTest(p: ProviderId, v: Record<string, string | null>): Promise<TestResult> {
  const need = (n: string) => {
    if (!v[n]) throw new Error(`${n} 값이 저장되어 있지 않습니다`);
    return v[n]!;
  };
  try {
    switch (p) {
      case "data_go_kr":
        return await dataGoKr(need("DATA_GO_KR_KEY"));
      case "sgis":
        return await sgis(need("SGIS_SERVICE_ID"), need("SGIS_SECRET_KEY"));
      case "kamis":
        return await kamis(need("KAMIS_CERT_KEY"), need("KAMIS_CERT_ID"));
      case "gemini":
        return await gemini(need("GEMINI_API_KEY"), v.GEMINI_MODEL ?? null);
    }
  } catch (e) {
    const msg = e instanceof Error && e.message.endsWith("저장되어 있지 않습니다") ? e.message : netError(e);
    return { ok: false, msg };
  }
}
