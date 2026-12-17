import { Suspense } from "react";
import { LoginForm } from "./login-form";

export const metadata = { title: "로그인 · E플러스마트 BI" };

async function InactiveNotice({ searchParams }: { searchParams: Promise<{ inactive?: string }> }) {
  const { inactive } = await searchParams;
  if (!inactive) return null;
  return (
    <p role="alert" className="mb-4 rounded-xl border border-amber-300/80 bg-amber-50/80 px-3.5 py-2.5 text-sm font-medium text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/40 dark:text-amber-200">
      <span aria-hidden className="mr-1.5">⚠</span>
      사용이 중지된 계정입니다. 경영관리 담당자에게 문의하세요.
    </p>
  );
}

export default function LoginPage({ searchParams }: { searchParams: Promise<{ inactive?: string }> }) {
  return (
    <main className="relative flex min-h-dvh flex-col items-center justify-center overflow-hidden px-5 py-10">
      <div aria-hidden className="pointer-events-none absolute -top-24 -left-24 size-96 rounded-full bg-indigo-500/18 blur-3xl" />
      <div aria-hidden className="pointer-events-none absolute top-1/4 -right-24 size-96 rounded-full bg-cyan-400/20 blur-3xl" />
      <div aria-hidden className="pointer-events-none absolute -bottom-24 left-1/3 size-80 rounded-full bg-rose-400/14 blur-3xl" />

      <div className="demo-card relative w-full max-w-sm overflow-hidden rounded-3xl border border-white/70 p-7 backdrop-blur-xl sm:p-8 dark:border-hairline">
        <div aria-hidden className="absolute inset-x-0 top-0 h-1.5 bg-gradient-to-r from-indigo-500 via-cyan-400 to-rose-400" />

        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3 flex size-14 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-600 via-violet-600 to-cyan-500 text-lg font-extrabold tracking-tight text-white shadow-lg shadow-indigo-500/30">
            E+
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-500/10 px-3 py-0.5 text-xs font-semibold text-indigo-700 dark:bg-indigo-400/15 dark:text-indigo-300">
            <span className="size-1.5 rounded-full bg-indigo-500" aria-hidden />
            E플러스마트 BI
          </span>
          <h1 className="mt-2.5 text-2xl font-bold tracking-tight text-ink">로그인</h1>
        </div>

        <Suspense fallback={null}>
          <InactiveNotice searchParams={searchParams} />
        </Suspense>
        <LoginForm />

        <p className="mt-6 rounded-xl border border-hairline bg-surface-2/80 px-3.5 py-2.5 text-xs leading-relaxed text-ink-2">
          비밀번호 없이, 등록된 이메일로 받은 인증번호로 로그인합니다. 사용자 등록은 경영관리 담당자에게 요청하세요.
        </p>
      </div>

      <p className="relative mt-5 text-xs font-medium text-ink-2">
        © E플러스마트 BI · Executive Intelligence Platform
      </p>
    </main>
  );
}
