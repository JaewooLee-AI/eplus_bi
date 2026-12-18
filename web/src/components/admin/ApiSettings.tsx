"use client";

import { useState, useTransition } from "react";
import { saveSetting, testProvider } from "@/app/admin/settings/actions";
import { PROVIDERS, type Provider } from "@/lib/api-providers";
import type { TestResult } from "@/lib/api-tests";

export type SettingRow = {
  name: string;
  provider: string;
  label: string;
  is_secret: boolean;
  plain_value: string | null;
  masked: string | null;
  updated_at: string | null;
  updated_by: string | null;
  last_check_at: string | null;
  last_check_ok: boolean | null;
  last_check_msg: string | null;
};

const when = (s: string | null) =>
  s ? new Date(s).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "short", timeStyle: "short" }) : "";

function Field({ row, models }: { row: SettingRow; models: string[] }) {
  const [value, setValue] = useState(row.is_secret ? "" : row.plain_value ?? "");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const save = (v: string) =>
    start(async () => {
      const r = await saveSetting(row.name, v);
      setMsg({ ok: r.ok, text: r.message });
      if (r.ok && row.is_secret) setValue("");
    });
  const isModel = row.name === "GEMINI_MODEL";
  return (
    <div className="grid gap-1.5 sm:grid-cols-[190px_1fr] sm:items-start">
      <label htmlFor={row.name} className="pt-2 text-xs font-semibold text-ink">
        {row.label}
        <span className="block font-mono text-[10px] font-normal text-ink-2">{row.name}</span>
      </label>
      <div>
        <div className="flex flex-wrap gap-2">
          {isModel ? (
            <select
              id={row.name}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              className="min-w-0 flex-1 rounded-lg border border-hairline bg-surface px-3 py-2 text-sm text-ink"
            >
              <option value="">{models.length ? "모델 선택" : "먼저 연결 시험을 눌러 모델 목록을 불러오세요"}</option>
              {value && !models.includes(value) && <option value={value}>{value}</option>}
              {models.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          ) : (
            <input
              id={row.name}
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder={row.masked ? `저장됨 ${row.masked} — 바꾸려면 새 값 입력` : "값 입력"}
              className="min-w-0 flex-1 rounded-lg border border-hairline bg-surface px-3 py-2 font-mono text-sm text-ink placeholder:font-sans placeholder:text-ink-2/70"
            />
          )}
          <button
            type="button"
            disabled={pending || (row.is_secret && !value.trim())}
            onClick={() => save(value)}
            className="rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-40"
          >
            저장
          </button>
          {row.is_secret && row.masked && (
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                if (confirm(`${row.label} 값을 삭제할까요? 이 키를 쓰는 자동 수집이 멈춥니다.`)) save("");
              }}
              className="rounded-lg border border-hairline px-3 py-2 text-xs font-semibold text-ink-2 hover:text-rose-600"
            >
              삭제
            </button>
          )}
        </div>
        <p className="mt-1 text-[11px] text-ink-2">
          {row.is_secret
            ? row.masked
              ? `저장됨 ${row.masked} · ${when(row.updated_at)}${row.updated_by ? ` · ${row.updated_by}` : ""}`
              : "저장된 값 없음"
            : row.plain_value
              ? `현재 ${row.plain_value} · ${when(row.updated_at)}`
              : "선택 안 됨"}
          {msg && <span className={`ml-2 font-semibold ${msg.ok ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300"}`}>{msg.text}</span>}
        </p>
      </div>
    </div>
  );
}

/** 고객 계정으로 전환할 때 새로 신청·승인받아야 하는 목록. 연결 시험 결과가 있으면 항목별 상태 표시 */
function Requirements({ p, services, lastMsg }: { p: Provider; services?: TestResult["services"]; lastMsg: string | null }) {
  const stateOf = (check?: string): boolean | null => {
    if (!check) return null;
    const fresh = services?.find((s) => s.service === check);
    if (fresh) return fresh.ok;
    const m = lastMsg?.split(" / ").find((x) => x.includes(`${check}:`));
    return m ? m.includes(`${check}: 정상`) : null;
  };
  return (
    <div className="mt-4 rounded-xl border border-dashed border-hairline px-3 py-2.5">
      <p className="text-[11px] font-bold text-ink">
        고객 계정 전환 시 신청·승인 필요 {p.requirements.length > 1 && <span className="font-normal text-ink-2">({p.requirements.length}개 — 각각 따로 활용신청)</span>}
      </p>
      <ul className="mt-1.5 space-y-1.5">
        {p.requirements.map((r) => {
          const ok = stateOf(r.check);
          return (
            <li key={r.name} className="flex gap-2 text-[11px] leading-snug">
              <span aria-hidden className="w-4 shrink-0 text-center">{ok === true ? "✅" : ok === false ? "⚠️" : "•"}</span>
              <span className="min-w-0">
                {r.url ? (
                  <a href={r.url} target="_blank" rel="noreferrer" className="font-semibold text-indigo-700 underline-offset-2 hover:underline dark:text-indigo-300">
                    {r.name} ↗
                  </a>
                ) : (
                  <span className="font-semibold text-ink">{r.name}</span>
                )}
                <span className="text-ink-2"> — {r.usedFor}</span>
                {ok === false && <span className="font-semibold text-rose-700 dark:text-rose-300"> · 현재 키로 미승인</span>}
                {r.api && <span className="block font-mono text-[10px] text-ink-2">{r.api}</span>}
                {r.caution && <span className="block text-amber-800 dark:text-amber-200">※ {r.caution}</span>}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function ProviderCard({ p, rows }: { p: Provider; rows: SettingRow[] }) {
  const [result, setResult] = useState<TestResult | null>(null);
  const [pending, start] = useTransition();
  const main = rows.find((r) => r.is_secret);
  const configured = rows.filter((r) => r.is_secret).every((r) => r.masked);
  const status = !configured
    ? { tone: "bg-slate-500/10 text-ink-2 ring-slate-500/30", text: "미설정" }
    : main?.last_check_ok === true
      ? { tone: "bg-emerald-500/10 text-emerald-700 ring-emerald-500/30 dark:text-emerald-300", text: "연결 정상" }
      : main?.last_check_ok === false
        ? { tone: "bg-rose-500/10 text-rose-700 ring-rose-500/30 dark:text-rose-300", text: "연결 실패" }
        : { tone: "bg-amber-500/10 text-amber-700 ring-amber-500/30 dark:text-amber-300", text: "시험 전" };

  return (
    <section className="demo-card rounded-2xl border border-hairline p-5">
      <header className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-2 text-[15px] font-bold text-ink">
            {p.title}
            <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${status.tone}`}>{status.text}</span>
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-ink-2">{p.desc}</p>
          <p className="mt-1 text-[11px] text-ink-2">
            사용처: {p.usedBy.join(" · ")} ·{" "}
            <a href={p.applyUrl} target="_blank" rel="noreferrer" className="font-semibold text-indigo-700 underline-offset-2 hover:underline dark:text-indigo-300">
              {p.applyLabel} ↗
            </a>
          </p>
          {p.note && <p className="mt-1.5 rounded-lg bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-200">{p.note}</p>}
        </div>
        <button
          type="button"
          disabled={pending || !configured}
          onClick={() => start(async () => setResult(await testProvider(p.id)))}
          className="rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-3 py-2 text-xs font-semibold text-indigo-700 disabled:opacity-40 dark:text-indigo-300"
        >
          {pending ? "시험 중…" : "연결 시험"}
        </button>
      </header>

      <Requirements p={p} services={result?.services} lastMsg={main?.last_check_msg ?? null} />

      <div className="mt-4 space-y-3">
        {rows.map((r) => (
          <Field key={r.name} row={r} models={result?.models ?? []} />
        ))}
      </div>

      {(result || main?.last_check_at) && (
        <div className={`mt-4 rounded-xl border px-3 py-2.5 text-xs ${(result?.ok ?? main?.last_check_ok) ? "border-emerald-500/30 bg-emerald-500/5" : "border-rose-500/30 bg-rose-500/5"}`}>
          <p className="font-semibold text-ink">
            {result ? "방금 시험" : `마지막 시험 ${when(main?.last_check_at ?? null)}`}: {result ? result.msg : main?.last_check_msg?.split(" — ")[0]}
          </p>
          {result?.services && (
            <ul className="mt-1.5 space-y-0.5">
              {result.services.map((s) => (
                <li key={s.service} className="flex gap-2">
                  <span aria-hidden>{s.ok ? "✅" : "⚠️"}</span>
                  <span className="text-ink">{s.service}</span>
                  <span className="text-ink-2">— {s.msg}</span>
                </li>
              ))}
            </ul>
          )}
          {!result && main?.last_check_msg?.includes(" — ") && (
            <p className="mt-1 text-ink-2">{main.last_check_msg.split(" — ").slice(1).join(" — ")}</p>
          )}
        </div>
      )}
    </section>
  );
}

export function ApiSettings({ rows }: { rows: SettingRow[] }) {
  return (
    <div className="mt-4 space-y-4">
      <p className="rounded-xl bg-indigo-500/5 px-3 py-2.5 text-xs leading-relaxed text-ink-2 ring-1 ring-indigo-500/20">
        <b className="text-ink">고객 계정으로 바꿀 때:</b> 지금 키는 개발용(개인 명의)입니다. 고객 명의로 각 사이트에 가입한 뒤 카드마다 있는
        ‘신청·승인 필요’ 목록을 <b className="text-ink">모두</b> 신청하고, 승인되면 새 키를 저장 → 연결 시험으로 전부 ✅인지 확인하세요.
        공공데이터포털은 키가 하나여도 서비스마다 활용신청이 따로 필요합니다 (승인 반영까지 보통 1~2시간).
      </p>
      {PROVIDERS.map((p) => (
        <ProviderCard key={p.id} p={p} rows={p.names.map((n) => rows.find((r) => r.name === n)).filter((r): r is SettingRow => !!r)} />
      ))}
      <p className="text-[11px] leading-relaxed text-ink-2">
        연결 시험은 서버(Vercel, 도쿄)에서 외부 API를 실제로 호출합니다. 일부 공공 API는 해외 서버 접속을 막을 수 있어, 화면 시험이 실패해도 매일 수집(GitHub Actions)은 정상일 수 있습니다.
        키 값은 브라우저로 내려오지 않습니다.
      </p>
    </div>
  );
}
