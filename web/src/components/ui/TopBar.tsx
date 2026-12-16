import Link from "next/link";
import { signOut } from "@/app/login/actions";
import { ROLE_LABEL } from "@/lib/viewer";

const NAV = [
  { href: "/", label: "경영 대시보드" },
  { href: "/finance", label: "경리 업무" },
  { href: "/store", label: "지점 현황" },
];
const RECON_NAV = { href: "/reconcile", label: "대사 업무" };
const VENDOR_NAV = { href: "/vendors", label: "매입처·고정비" };
const UPLOAD_NAV = { href: "/upload", label: "데이터 업로드" };
const ADMIN_NAV = { href: "/admin/users", label: "사용자 관리" };

/** 공통 상단: 서비스명 · 화면 전환 · 기준일 · 사용자 · 로그아웃 */
export function TopBar({
  active,
  name,
  role,
  asOf,
  showNav = true,
}: {
  active: "/" | "/finance" | "/reconcile" | "/vendors" | "/fixed-costs" | "/store" | "/upload" | "/admin/users";
  name: string;
  role?: string;
  asOf: string | null;
  showNav?: boolean;
}) {
  return (
    <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <div className="mr-auto flex min-w-0 max-w-full flex-wrap items-center gap-x-5 gap-y-1">
        <p className="text-xs text-ink-2">
          E플러스마트 BI <span className="ml-1 rounded bg-warning/25 px-1.5 py-0.5 text-[10px] font-semibold text-ink">DEMO</span>
        </p>
        {showNav && (
          <nav aria-label="화면 전환" className="flex max-w-full gap-1 overflow-x-auto rounded-lg border border-hairline bg-surface p-0.5">
            {[
              ...NAV.slice(0, 2),
              ...(role === "owner" || role === "finance" || role === "consultant" ? [RECON_NAV, VENDOR_NAV] : []),
              ...NAV.slice(2),
              ...(role === "owner" || role === "finance" ? [UPLOAD_NAV] : []),
              ...(role === "owner" ? [ADMIN_NAV] : []),
            ].map((n) => (
              <Link
                key={n.href}
                href={n.href}
                aria-current={active === n.href || (n.href === "/vendors" && active === "/fixed-costs") ? "page" : undefined}
                className={`rounded-md px-3 py-1.5 text-sm whitespace-nowrap ${
                  active === n.href || (n.href === "/vendors" && active === "/fixed-costs") ? "bg-ink text-surface font-medium" : "text-ink-2 hover:text-ink"
                }`}
              >
                {n.label}
              </Link>
            ))}
          </nav>
        )}
      </div>
      {asOf && <span className="text-xs text-ink-2">기준일 {asOf}</span>}
      <span className="text-xs text-ink-2">
        {name}
        {role && ROLE_LABEL[role] !== name ? ` · ${ROLE_LABEL[role] ?? role}` : ""}
      </span>
      <form action={signOut}>
        <button className="h-8 rounded-md border border-hairline bg-surface px-3 text-xs text-ink">로그아웃</button>
      </form>
    </header>
  );
}

/** 권한 없음 안내 */
export function NoAccess({ title, role }: { title: string; role?: string }) {
  return (
    <section className="mt-6 rounded-2xl border border-hairline bg-surface p-6">
      <h1 className="text-lg font-semibold">{title} 열람 권한이 없습니다</h1>
      <p className="mt-2 text-sm text-ink-2">
        {role
          ? `현재 역할(${ROLE_LABEL[role] ?? role})은 경영관리·경리 전용 화면을 볼 수 없습니다.`
          : "계정에 역할이 지정되지 않았습니다. 관리자에게 역할 등록을 요청하세요."}
      </p>
    </section>
  );
}
