"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Badge, BrandLogo } from "@/components/ui";
import { UI_TEXT } from "@/lib/i18n";
import { LogoutButton } from "./LogoutButton";

const TECH_NAV_ITEMS = [
  { href: "/tech/activities", label: UI_TEXT.tech.nav.activities },
  { href: "/tech/purchases", label: UI_TEXT.tech.nav.purchases },
  { href: "/tech/transfers", label: UI_TEXT.tech.nav.transfers },
  { href: "/tech/ranking", label: UI_TEXT.tech.nav.ranking },
  { href: "/tech/evaluations", label: UI_TEXT.tech.nav.evaluations },
  { href: "/tech/corrections", label: UI_TEXT.tech.nav.corrections },
];

export interface TechShellProps {
  eventName: string;
  roleLabel: string;
  evaluationBar: ReactNode;
  children: ReactNode;
}

/**
 * Authenticated technical team shell.
 * Reserves the evaluation bar slot at the very top of the viewport.
 */
export function TechShell({
  eventName,
  roleLabel,
  evaluationBar,
  children,
}: TechShellProps) {
  const pathname = usePathname();

  return (
    <div className="min-h-screen bg-[var(--color-background)]">
      {evaluationBar}

      <header className="border-b border-[var(--color-border-dark)] bg-[var(--color-background)]">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <BrandLogo variant="textual" height={26} />
            <div className="hidden h-5 w-px bg-[var(--color-border-dark)] sm:block" />
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="truncate text-[var(--text-sm)] font-bold text-[var(--color-text-primary)]">
                {eventName}
              </span>
              <Badge variant="cyan" className="capitalize">
                {roleLabel}
              </Badge>
            </div>
          </div>

          <LogoutButton />
        </div>
      </header>

      <nav
        aria-label={UI_TEXT.tech.navTitle}
        className="border-b border-[var(--color-border-dark)] bg-[var(--color-surface-dark)]"
      >
        <div className="mx-auto flex w-full max-w-5xl items-center gap-1.5 overflow-x-auto px-4 py-2">
          {TECH_NAV_ITEMS.map((item) => {
            const active =
              pathname === item.href ||
              (item.href !== "/tech/ranking" &&
                pathname.startsWith(`${item.href}/`));
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`min-h-10 shrink-0 inline-flex items-center rounded-[var(--radius-pill)] px-4 py-1.5 text-[var(--text-xs)] font-bold transition-colors ${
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

      <main className="mx-auto w-full max-w-5xl px-4 py-6">{children}</main>
    </div>
  );
}
