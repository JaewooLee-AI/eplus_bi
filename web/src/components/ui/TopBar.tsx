import Link from "next/link";
import { signOut } from "@/app/login/actions";
import { ROLE_LABEL } from "@/lib/viewer";
import {
  IconCalendar,
  IconDashboard,
  IconFinance,
  IconLock,
  IconLogout,
  IconReconcile,
  IconShieldAlert,
  IconStore,
  IconTrendUp,
  IconUpload,
  IconUsers,
  IconVendors,
  IconWeather,
  IconBasket,
  IconBell,
  IconMap,
} from "./Icons";

const NAV = [
  { href: "/", label: "경영 대시보드", icon: IconDashboard },
  { href: "/finance", label: "경리 업무", icon: IconFinance },
  { href: "/store", label: "지점 현황", icon: IconStore },
  { href: "/weather", label: "날씨 분석", icon: IconWeather },
  { href: "/forecast", label: "수요 예측", icon: IconTrendUp },
  { href: "/ordering", label: "신선 발주", icon: IconBasket },
  { href: "/markdown", label: "마감·알림", icon: IconBell },
  { href: "/area", label: "상권·시세", icon: IconMap },
];
const RECON_NAV = { href: "/reconcile", label: "대사 업무", icon: IconReconcile };
const VENDOR_NAV = { href: "/vendors", label: "매입처·고정비", icon: IconVendors };
const UPLOAD_NAV = { href: "/upload", label: "데이터 업로드", icon: IconUpload };
const ADMIN_NAV = { href: "/admin/users", label: "사용자 관리", icon: IconUsers };
const SETTINGS_NAV = { href: "/admin/settings", label: "API 설정", icon: IconLock };

/** 공통 상단: 서비스명 · 화면 전환 · 기준일 · 사용자 · 로그아웃 */
export function TopBar({
  active,
  name,
  role,
  asOf,
  showNav = true,
}: {
  active: "/" | "/finance" | "/reconcile" | "/vendors" | "/fixed-costs" | "/store" | "/weather" | "/forecast" | "/ordering" | "/markdown" | "/area" | "/upload" | "/admin/users" | "/admin/settings";
  name: string;
  role?: string;
  asOf: string | null;
  showNav?: boolean;
}) {
  const initial = (name.trim()[0] ?? "E").toUpperCase();

  return (
    <header className="glass-bar sticky top-3 z-30 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-white/70 px-3.5 py-2.5 dark:border-hairline">
      <div className="mr-auto flex min-w-0 max-w-full flex-wrap items-center gap-x-4 gap-y-2">
        <Link href="/" className="group flex items-center gap-2.5 shrink-0">
          <span className="flex size-8 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 via-violet-600 to-cyan-500 text-xs font-extrabold tracking-tight text-white shadow-sm transition-transform group-hover:scale-105">
            E+
          </span>
          <span className="flex items-center gap-1.5 text-sm font-bold tracking-tight text-ink">
            E플러스마트 BI
            <span className="rounded-full bg-gradient-to-r from-indigo-500 via-violet-500 to-sky-500 px-2 py-0.5 text-[10px] font-bold tracking-wider text-white shadow-xs">
              DEMO
            </span>
          </span>
        </Link>

        {showNav && (
          <nav
            aria-label="화면 전환"
            className="flex max-w-full gap-1 overflow-x-auto rounded-xl border border-hairline/80 bg-surface-2/80 p-1"
          >
            {[
              ...NAV.slice(0, 2),
              ...(role === "owner" || role === "finance" || role === "consultant" ? [RECON_NAV, VENDOR_NAV] : []),
              ...NAV.slice(2),
              ...(role === "owner" || role === "finance" ? [UPLOAD_NAV] : []),
              ...(role === "owner" ? [ADMIN_NAV, SETTINGS_NAV] : []),
            ].map((n) => {
              const Icon = n.icon;
              const isCurrent = active === n.href || (n.href === "/vendors" && active === "/fixed-costs");
              return (
                <Link
                  key={n.href}
                  href={n.href}
                  aria-current={isCurrent ? "page" : undefined}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] whitespace-nowrap transition-all ${
                    isCurrent
                      ? "bg-gradient-to-r from-indigo-600 via-violet-600 to-sky-500 font-semibold text-white shadow-sm shadow-indigo-500/25"
                      : "font-medium text-ink-2 hover:bg-surface hover:text-ink"
                  }`}
                >
                  <Icon className={`size-3.5 shrink-0 ${isCurrent ? "text-white" : "text-ink-2"}`} />
                  {n.label}
                </Link>
              );
            })}
          </nav>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {asOf && (
          <span className="tabular inline-flex items-center gap-1.5 rounded-full border border-indigo-200/80 bg-indigo-50/80 px-2.5 py-1 text-xs font-medium text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-950/60 dark:text-indigo-200">
            <span className="size-1.5 rounded-full bg-emerald-500" aria-hidden />
            <IconCalendar className="size-3.5 opacity-80" />
            기준일 {asOf}
          </span>
        )}
        <span className="inline-flex items-center gap-2 rounded-full border border-hairline bg-surface/90 py-0.5 pr-2.5 pl-1 text-xs font-medium text-ink">
          <span className="flex size-6 items-center justify-center rounded-full bg-gradient-to-br from-violet-500 to-sky-500 text-[11px] font-bold text-white">
            {initial}
          </span>
          <span>
            {name}
            {role && ROLE_LABEL[role] !== name ? (
              <span className="ml-1 text-ink-2">· {ROLE_LABEL[role] ?? role}</span>
            ) : null}
          </span>
        </span>
        <form action={signOut}>
          <button className="inline-flex h-8 items-center gap-1.5 rounded-full border border-hairline bg-surface/90 px-3 text-xs font-medium text-ink-2 transition-colors hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 dark:hover:border-rose-500/40 dark:hover:bg-rose-950/50 dark:hover:text-rose-300">
            <IconLogout className="size-3.5" />
            로그아웃
          </button>
        </form>
      </div>
    </header>
  );
}

/** 권한 없음 안내 */
export function NoAccess({ title, role }: { title: string; role?: string }) {
  return (
    <section className="demo-card relative mt-6 overflow-hidden rounded-2xl border border-hairline p-6 sm:p-8">
      <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-rose-500 via-amber-500 to-indigo-500" />
      <div className="flex items-start gap-4">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-rose-500/10 text-rose-600 dark:text-rose-400">
          <IconShieldAlert className="size-6" />
        </span>
        <div>
          <h1 className="text-lg font-bold text-ink">{title} 열람 권한이 없습니다</h1>
          <p className="mt-1.5 text-sm leading-relaxed text-ink-2">
            {role
              ? `현재 역할(${ROLE_LABEL[role] ?? role})은 경영관리·경리 전용 화면을 볼 수 없습니다.`
              : "계정에 역할이 지정되지 않았습니다. 관리자에게 역할 등록을 요청하세요."}
          </p>
        </div>
      </div>
    </section>
  );
}
