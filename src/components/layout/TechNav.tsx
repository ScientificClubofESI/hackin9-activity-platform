"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { UI_TEXT } from "@/lib/i18n";

const TECH_LINKS = [
  { href: "/tech/ranking", label: UI_TEXT.tech.nav.ranking },
  { href: "/tech/activities", label: UI_TEXT.tech.nav.activities },
  {
    href: "/tech/activities/find_the_word",
    label: UI_TEXT.tech.nav.findTheWord,
  },
  { href: "/tech/purchases", label: UI_TEXT.tech.nav.purchases },
  { href: "/tech/transfers", label: UI_TEXT.tech.nav.transfers },
  { href: "/tech/manual", label: UI_TEXT.tech.nav.manual },
  { href: "/tech/corrections", label: UI_TEXT.tech.nav.corrections },
  { href: "/tech/evaluations", label: UI_TEXT.tech.nav.evaluations },
];

export function TechNav() {
  const pathname = usePathname();

  return (
    <nav
      aria-label={UI_TEXT.tech.navTitle}
      className="border-b border-[var(--color-border-dark)] bg-[var(--color-surface-dark)]"
    >
      <div className="mx-auto flex w-full max-w-5xl items-center gap-1.5 overflow-x-auto px-4 py-2">
        {TECH_LINKS.map((item) => {
          const active = pathname === item.href;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`shrink-0 rounded-[var(--radius-sm)] px-3 py-1.5 text-xs font-bold transition-colors ${
                active
                  ? "bg-[var(--color-brand-cyan)] text-[var(--color-text-dark)]"
                  : "text-[var(--color-text-muted)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)]"
              }`}
            >
              {item.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
