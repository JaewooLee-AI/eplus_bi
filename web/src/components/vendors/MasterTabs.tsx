import Link from "next/link";

/** 기준정보(매입처·고정비) 하위 탭 */
export function MasterTabs({ active }: { active: "vendors" | "fixed" }) {
  const tabs = [
    { key: "vendors", href: "/vendors", label: "매입처" },
    { key: "fixed", href: "/fixed-costs", label: "고정비" },
  ] as const;
  return (
    <nav aria-label="기준정보" className="mt-5 inline-flex gap-1.5 rounded-2xl border border-hairline bg-surface p-1.5 shadow-xs">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          aria-current={active === t.key ? "page" : undefined}
          className={`rounded-xl px-4 py-1.5 text-xs font-semibold transition-all ${
            active === t.key
              ? "bg-gradient-to-r from-indigo-600 via-violet-600 to-sky-500 text-white shadow-sm"
              : "text-ink-2 hover:bg-surface-2 hover:text-ink"
          }`}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
