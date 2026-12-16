import { Suspense } from "react";
import { LoginForm } from "./login-form";

export const metadata = { title: "로그인 · E플러스마트 BI" };

async function InactiveNotice({ searchParams }: { searchParams: Promise<{ inactive?: string }> }) {
  const { inactive } = await searchParams;
  if (!inactive) return null;
  return (
    <p role="alert" className="mb-4 rounded-lg border border-hairline bg-page px-3 py-2 text-sm text-ink">
      <span aria-hidden className="mr-1">⚠</span>
      사용이 중지된 계정입니다. 경영관리 담당자에게 문의하세요.
    </p>
  );
}

export default function LoginPage({ searchParams }: { searchParams: Promise<{ inactive?: string }> }) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-page px-5">
      <div className="w-full max-w-sm rounded-2xl border border-hairline bg-surface p-7 shadow-sm">
        <p className="text-xs font-medium tracking-wide text-ink-2">E플러스마트 BI</p>
        <h1 className="mt-1 mb-6 text-xl font-semibold text-ink">로그인</h1>
        <Suspense fallback={null}>
          <InactiveNotice searchParams={searchParams} />
        </Suspense>
        <LoginForm />
        <p className="mt-6 text-xs leading-relaxed text-ink-2">
          비밀번호 없이, 등록된 이메일로 받은 인증번호로 로그인합니다. 사용자 등록은 경영관리
          담당자에게 요청하세요.
        </p>
      </div>
    </main>
  );
}
