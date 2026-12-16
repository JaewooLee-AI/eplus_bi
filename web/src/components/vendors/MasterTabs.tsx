import Link from "next/link";

/** 기준정보(매입처·고정비) 하위 탭 */
export function MasterTabs({ active }: { active: "vendors" | "fixed" }) {
  const tabs = [
    { key: "vendors", href: "/vendors", label: "매입처" },
    { key: "fixed", href: "/fixed-costs", label: "고정비" },
  ] as const;
  return (
    <nav aria-label="기준정보" className="mt-5 flex gap-1 border-b border-hairline">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          aria-current={active === t.key ? "page" : undefined}
          className={`-mb-px border-b-2 px-3 py-2 text-sm ${
            active === t.key ? "border-ink font-medium text-ink" : "border-transparent text-ink-2 hover:text-ink"
          }`}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
