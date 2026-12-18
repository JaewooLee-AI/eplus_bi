"use client";

import { useActionState, useState, useTransition } from "react";
import { registerUser, removeUser, setActive, updateUser, type AdminResult } from "@/app/admin/users/actions";

export type AppUser = {
  email: string;
  display_name: string;
  role: string;
  store_code: string | null;
  active: boolean;
  linked: boolean;
  lastSignIn: string;
  created: string;
};

const ROLES = [
  { value: "owner", label: "경영관리", help: "모든 화면 + 사용자 관리" },
  { value: "finance", label: "경리", help: "경영 대시보드·경리 업무·지점 현황" },
  { value: "store_manager", label: "지점장", help: "담당 지점 현황만" },
];
const ROLE_LABEL: Record<string, string> = {
  ...Object.fromEntries(ROLES.map((r) => [r.value, r.label])),
  consultant: "분석가",
  marketing: "마케팅",
  md: "MD",
};
const ROLE_PILL: Record<string, string> = {
  owner: "bg-violet-500/12 text-violet-700 ring-1 ring-violet-500/20 dark:bg-violet-400/15 dark:text-violet-300",
  finance: "bg-sky-500/12 text-sky-700 ring-1 ring-sky-500/20 dark:bg-sky-400/15 dark:text-sky-300",
  store_manager: "bg-emerald-500/12 text-emerald-700 ring-1 ring-emerald-500/20 dark:bg-emerald-400/15 dark:text-emerald-300",
};
const STORES = [
  { code: "PN", name: "평내점" },
  { code: "HP", name: "광주점" },
  { code: "TG", name: "퇴계원점" },
];
const STORE_NAME: Record<string, string> = Object.fromEntries(STORES.map((s) => [s.code, s.name]));

const field =
  "h-9 rounded-lg border border-hairline bg-surface-2/80 px-2.5 text-sm text-ink outline-none transition-all focus:border-accent focus:bg-surface focus:ring-2 focus:ring-accent/15 disabled:opacity-50";
const btn = "h-9 rounded-lg px-3.5 text-sm font-semibold whitespace-nowrap transition-all disabled:opacity-50";

function Message({ r }: { r: AdminResult | null }) {
  if (!r) return null;
  return (
    <p
      role={r.ok ? "status" : "alert"}
      className={`mt-3 rounded-xl px-3.5 py-2 text-sm font-medium ${
        r.ok
          ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
          : "bg-rose-500/12 text-critical"
      }`}
    >
      <span aria-hidden className="mr-1.5">{r.ok ? "✓" : "⚠"}</span>
      {r.message}
    </p>
  );
}

function RoleStoreFields({
  role,
  store,
  onRole,
  onStore,
  disabled,
  idPrefix,
}: {
  role: string;
  store: string;
  onRole: (v: string) => void;
  onStore: (v: string) => void;
  disabled?: boolean;
  idPrefix: string;
}) {
  return (
    <>
      <label className="flex flex-col gap-1 text-xs font-medium text-ink-2" htmlFor={`${idPrefix}-role`}>
        역할
        <select id={`${idPrefix}-role`} name="role" value={role} onChange={(e) => onRole(e.target.value)} disabled={disabled} className={field} required>
          <option value="" disabled>
            선택
          </option>
          {ROLES.map((r) => (
            <option key={r.value} value={r.value}>
              {r.label}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs font-medium text-ink-2" htmlFor={`${idPrefix}-store`}>
        담당 지점
        <select
          id={`${idPrefix}-store`}
          name="store_code"
          value={role === "store_manager" ? store : ""}
          onChange={(e) => onStore(e.target.value)}
          disabled={disabled || role !== "store_manager"}
          required={role === "store_manager"}
          className={field}
        >
          <option value="">{role === "store_manager" ? "선택" : "해당 없음"}</option>
          {STORES.map((s) => (
            <option key={s.code} value={s.code}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}

export function RegisterForm() {
  const [role, setRole] = useState("");
  const [store, setStore] = useState("");
  const [formKey, setFormKey] = useState(0);
  const [result, action, pending] = useActionState<AdminResult | null, FormData>(async (prev, fd) => {
    const r = await registerUser(prev, fd);
    if (r.ok) {
      setRole("");
      setStore("");
      setFormKey((k) => k + 1);
    }
    return r;
  }, null);

  return (
    <>
      <form key={formKey} action={action} className="mt-3 grid gap-3 sm:grid-cols-[1.6fr_1fr_0.9fr_0.9fr_auto] sm:items-end">
        <label className="flex flex-col gap-1 text-xs font-medium text-ink-2">
          이메일
          <input name="email" type="email" required autoComplete="off" placeholder="name@example.com" className={field} />
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-ink-2">
          이름(표시명)
          <input name="display_name" required autoComplete="off" placeholder="예: 홍길동 / 평내 지점장" className={field} />
        </label>
        <RoleStoreFields role={role} store={store} onRole={setRole} onStore={setStore} idPrefix="new" />
        <button disabled={pending} className={`${btn} btn-gradient text-white`}>
          {pending ? "등록 중…" : "등록"}
        </button>
      </form>
      <p className="mt-2.5 text-xs text-ink-2">
        {ROLES.map((r) => `${r.label}: ${r.help}`).join(" · ")}
      </p>
      <Message r={result} />
    </>
  );
}

export function UserTable({ users, myEmail }: { users: AppUser[]; myEmail: string }) {
  const [msg, setMsg] = useState<AdminResult | null>(null);
  return (
    <>
      <Message r={msg} />
      <div className="mt-3 overflow-x-auto rounded-xl border border-hairline">
        <table className="w-full min-w-[820px] text-sm">
          <thead className="bg-surface-2 text-left text-xs text-ink-2">
            <tr className="border-b border-hairline">
              <th className="px-3 py-2.5 font-semibold">이메일</th>
              <th className="py-2.5 pr-3 font-semibold">이름</th>
              <th className="py-2.5 pr-3 font-semibold">역할</th>
              <th className="py-2.5 pr-3 font-semibold">지점</th>
              <th className="py-2.5 pr-3 font-semibold">상태</th>
              <th className="py-2.5 pr-3 font-semibold">최근 로그인</th>
              <th className="px-3 py-2.5 font-semibold">
                <span className="sr-only">작업</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <Row key={u.email} u={u} isMe={u.email === myEmail} onResult={setMsg} />
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Row({ u, isMe, onResult }: { u: AppUser; isMe: boolean; onResult: (r: AdminResult) => void }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(u.display_name);
  const [role, setRole] = useState(u.role);
  const [store, setStore] = useState(u.store_code ?? "");
  const [pending, start] = useTransition();

  const run = (fn: () => Promise<AdminResult>) =>
    start(async () => {
      const r = await fn();
      onResult(r);
      if (r.ok) setEditing(false);
    });

  const status = !u.active ? (
    <span className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-2.5 py-0.5 text-xs font-medium text-ink-2 ring-1 ring-hairline">
      <span aria-hidden>⏸</span>사용 중지
    </span>
  ) : u.linked ? (
    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300">
      <span aria-hidden>●</span>사용 중
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/14 px-2.5 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
      <span aria-hidden>○</span>첫 로그인 전
    </span>
  );

  if (editing) {
    return (
      <tr className="border-b border-hairline bg-indigo-50/50 last:border-0 dark:bg-indigo-950/25">
        <td className="px-3 py-2.5 align-bottom font-medium">{u.email}</td>
        <td className="py-2.5 pr-3 align-bottom">
          <input aria-label="이름" value={name} onChange={(e) => setName(e.target.value)} className={`${field} w-full`} />
        </td>
        <td colSpan={2} className="py-2.5 pr-3">
          <div className="grid grid-cols-2 gap-2">
            <RoleStoreFields role={role} store={store} onRole={setRole} onStore={setStore} disabled={pending} idPrefix={u.email} />
          </div>
        </td>
        <td className="py-2.5 pr-3 align-bottom">{status}</td>
        <td className="py-2.5 pr-3 align-bottom tabular-nums text-xs text-ink-2">{u.lastSignIn}</td>
        <td className="px-3 py-2.5 align-bottom">
          <div className="flex justify-end gap-1.5">
            <button
              disabled={pending}
              onClick={() => run(() => updateUser({ email: u.email, display_name: name, role, store_code: store || null }))}
              className={`${btn} btn-gradient text-white`}
            >
              저장
            </button>
            <button
              disabled={pending}
              onClick={() => {
                setEditing(false);
                setName(u.display_name);
                setRole(u.role);
                setStore(u.store_code ?? "");
              }}
              className={`${btn} border border-hairline bg-surface text-ink`}
            >
              취소
            </button>
          </div>
        </td>
      </tr>
    );
  }

  return (
    <tr className={`border-b border-hairline/70 transition-colors hover:bg-surface-2/70 last:border-0 ${u.active ? "" : "text-ink-2"}`}>
      <td className="px-3 py-2.5 font-medium">
        {u.email}
        {isMe && <span className="ml-1.5 rounded-full bg-indigo-500/12 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 dark:bg-indigo-400/20 dark:text-indigo-300">본인</span>}
      </td>
      <td className="py-2.5 pr-3 font-medium text-ink">{u.display_name}</td>
      <td className="py-2.5 pr-3">
        <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${ROLE_PILL[u.role] ?? "bg-surface-2 text-ink-2"}`}>
          {ROLE_LABEL[u.role] ?? u.role}
        </span>
      </td>
      <td className="py-2.5 pr-3">{u.store_code ? STORE_NAME[u.store_code] ?? u.store_code : "—"}</td>
      <td className="py-2.5 pr-3 whitespace-nowrap">{status}</td>
      <td className="py-2.5 pr-3 whitespace-nowrap tabular-nums text-xs text-ink-2">{u.lastSignIn}</td>
      <td className="px-3 py-2.5">
        <div className="flex justify-end gap-1.5">
          <button disabled={pending} onClick={() => setEditing(true)} className={`${btn} border border-hairline bg-surface text-ink hover:border-accent/50 hover:text-accent`}>
            수정
          </button>
          {!isMe &&
            (u.active ? (
              <button
                disabled={pending}
                onClick={() => {
                  if (confirm(`${u.display_name}(${u.email}) 계정을 사용 중지할까요?\n로그인과 모든 데이터 조회가 즉시 차단됩니다. 나중에 다시 사용하게 할 수 있습니다.`))
                    run(() => setActive(u.email, false));
                }}
                className={`${btn} border border-hairline bg-surface text-ink hover:bg-surface-2`}
              >
                사용 중지
              </button>
            ) : (
              <button disabled={pending} onClick={() => run(() => setActive(u.email, true))} className={`${btn} border border-emerald-300/70 bg-emerald-50/70 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-500/30 dark:bg-emerald-950/30 dark:text-emerald-300`}>
                사용 재개
              </button>
            ))}
          {!isMe && !u.linked && (
            <button
              disabled={pending}
              onClick={() => {
                if (confirm(`${u.email} 등록을 삭제할까요? (한 번도 로그인하지 않은 등록만 삭제됩니다)`)) run(() => removeUser(u.email));
              }}
              className={`${btn} border border-rose-200 bg-rose-50/70 text-critical hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-950/40`}
            >
              삭제
            </button>
          )}
        </div>
      </td>
    </tr>
  );
}
