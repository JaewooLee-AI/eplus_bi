"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { sendCode, verifyCode, type LoginState } from "./actions";
import { IconLock, IconMail } from "@/components/ui/Icons";

const INITIAL: LoginState = { step: "email", email: "", error: null, info: null, sentAt: 0 };
const RESEND_SEC = 60;

const inputCls =
  "h-11 w-full rounded-xl border border-hairline bg-surface-2/70 px-3.5 text-base text-ink outline-none transition-all focus:border-accent focus:bg-surface focus:ring-4 focus:ring-accent/15";
const primaryCls =
  "btn-gradient h-11 w-full rounded-xl font-semibold text-white disabled:opacity-60";

export function LoginForm() {
  const [state, action, pending] = useActionState<LoginState, FormData>(
    (prev, fd) => (fd.get("intent") === "verify" ? verifyCode(prev, fd) : sendCode(prev, fd)),
    INITIAL,
  );
  const [editing, setEditing] = useState(false);
  const step = editing ? "email" : state.step;

  return step === "email" ? (
    <form action={(fd) => { setEditing(false); action(fd); }} className="flex flex-col gap-4">
      <input type="hidden" name="intent" value="send" />
      <label className="flex flex-col gap-1.5 text-xs font-semibold text-ink-2">
        이메일
        <div className="relative">
          <IconMail className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-ink-2" />
          <input
            name="email"
            type="email"
            autoComplete="email"
            defaultValue={state.email}
            required
            autoFocus
            placeholder="name@eplusmart.co.kr"
            className={`${inputCls} pl-10`}
          />
        </div>
      </label>
      {state.error && (
        <p role="alert" className="rounded-lg bg-rose-500/10 px-3 py-2 text-xs font-medium text-critical">
          {state.error}
        </p>
      )}
      <button type="submit" disabled={pending} className={primaryCls}>
        {pending ? "발송 중…" : "인증번호 받기 →"}
      </button>
    </form>
  ) : (
    <CodeStep
      key={state.sentAt}
      state={state}
      pending={pending}
      action={action}
      onChangeEmail={() => setEditing(true)}
    />
  );
}

function CodeStep({
  state,
  pending,
  action,
  onChangeEmail,
}: {
  state: LoginState;
  pending: boolean;
  action: (fd: FormData) => void;
  onChangeEmail: () => void;
}) {
  const [left, setLeft] = useState(RESEND_SEC);
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    codeRef.current?.focus();
    const t = setInterval(() => setLeft((s) => (s > 0 ? s - 1 : 0)), 1000);
    return () => clearInterval(t);
  }, []);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2 rounded-xl border border-hairline bg-surface-2 px-3 py-2 text-sm text-ink">
        <span className="truncate font-semibold">{state.email}</span>
        <button type="button" onClick={onChangeEmail} className="shrink-0 text-xs font-semibold text-accent hover:underline">
          이메일 변경
        </button>
      </div>
      {state.info && <p className="rounded-lg bg-indigo-500/10 px-3 py-2 text-xs font-medium text-indigo-700 dark:text-indigo-300">{state.info}</p>}

      <form action={action} className="flex flex-col gap-4">
        <input type="hidden" name="intent" value="verify" />
        <input type="hidden" name="email" value={state.email} />
        <label className="flex flex-col gap-1.5 text-xs font-semibold text-ink-2">
          인증번호
          <div className="relative">
            <IconLock className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-ink-2" />
            <input
              ref={codeRef}
              name="token"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]*"
              maxLength={10}
              required
              placeholder="메일로 받은 숫자"
              className={`${inputCls} pl-10 tracking-[0.3em] tabular-nums placeholder:tracking-normal`}
            />
          </div>
        </label>
        {state.error && (
          <p role="alert" className="rounded-lg bg-rose-500/10 px-3 py-2 text-xs font-medium text-critical">
            {state.error}
          </p>
        )}
        <button type="submit" disabled={pending} className={primaryCls}>
          {pending ? "확인 중…" : "로그인"}
        </button>
      </form>

      <form action={action} className="text-center">
        <input type="hidden" name="intent" value="send" />
        <input type="hidden" name="email" value={state.email} />
        <button
          type="submit"
          disabled={pending || left > 0}
          className="text-xs font-medium text-ink-2 underline underline-offset-2 hover:text-accent disabled:no-underline disabled:opacity-60"
        >
          {left > 0 ? `인증번호 다시 받기 (${left}초 후)` : "인증번호 다시 받기"}
        </button>
      </form>
    </div>
  );
}
