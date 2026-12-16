"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { sendCode, verifyCode, type LoginState } from "./actions";

const INITIAL: LoginState = { step: "email", email: "", error: null, info: null, sentAt: 0 };
const RESEND_SEC = 60;

const inputCls =
  "h-11 rounded-lg border border-hairline bg-surface px-3 text-base text-ink outline-none focus:border-accent";
const primaryCls =
  "h-11 rounded-lg bg-accent font-medium text-white transition-opacity disabled:opacity-60";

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
      <label className="flex flex-col gap-1.5 text-sm text-ink-2">
        이메일
        <input
          name="email"
          type="email"
          autoComplete="email"
          defaultValue={state.email}
          required
          autoFocus
          className={inputCls}
        />
      </label>
      {state.error && (
        <p role="alert" className="text-sm text-critical">
          {state.error}
        </p>
      )}
      <button type="submit" disabled={pending} className={primaryCls}>
        {pending ? "발송 중…" : "인증번호 받기"}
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
      <p className="text-sm text-ink">
        <span className="font-medium">{state.email}</span>
        <button type="button" onClick={onChangeEmail} className="ml-2 text-xs text-accent underline">
          이메일 변경
        </button>
      </p>
      {state.info && <p className="text-sm text-ink-2">{state.info}</p>}

      <form action={action} className="flex flex-col gap-4">
        <input type="hidden" name="intent" value="verify" />
        <input type="hidden" name="email" value={state.email} />
        <label className="flex flex-col gap-1.5 text-sm text-ink-2">
          인증번호
          <input
            ref={codeRef}
            name="token"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={10}
            required
            placeholder="메일로 받은 숫자"
            className={`${inputCls} tracking-[0.3em] tabular-nums placeholder:tracking-normal`}
          />
        </label>
        {state.error && (
          <p role="alert" className="text-sm text-critical">
            {state.error}
          </p>
        )}
        <button type="submit" disabled={pending} className={primaryCls}>
          {pending ? "확인 중…" : "로그인"}
        </button>
      </form>

      <form action={action}>
        <input type="hidden" name="intent" value="send" />
        <input type="hidden" name="email" value={state.email} />
        <button
          type="submit"
          disabled={pending || left > 0}
          className="text-xs text-ink-2 underline disabled:no-underline disabled:opacity-60"
        >
          {left > 0 ? `인증번호 다시 받기 (${left}초 후)` : "인증번호 다시 받기"}
        </button>
      </form>
    </div>
  );
}
