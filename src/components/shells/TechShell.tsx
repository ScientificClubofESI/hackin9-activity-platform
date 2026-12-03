"use client";

import { useEffect, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  OrganizerProvider,
  useOrganizer,
} from "@/components/tech/OrganizerContext";
import { Badge, Select } from "@/components/ui";
import { formatRoleLabel } from "@/lib/formatters";
import { UI_TEXT } from "@/lib/i18n";
import { LogoutButton } from "./LogoutButton";
import { ShellTopBar } from "./ShellTopBar";

const TECH_NAV_ITEMS = [
  { href: "/tech/activities", label: UI_TEXT.tech.nav.activities },
  { href: "/tech/purchases", label: UI_TEXT.tech.nav.purchases },
  { href: "/tech/transfers", label: UI_TEXT.tech.nav.transfers },
  { href: "/tech/ranking", label: UI_TEXT.tech.nav.ranking },
  { href: "/tech/evaluations", label: UI_TEXT.tech.nav.evaluations },
  { href: "/tech/corrections", label: UI_TEXT.tech.nav.corrections },
];

export interface OrganizerTopBarSelectProps {
  selectId?: string;
  fullWidth?: boolean;
}

export function OrganizerTopBarSelect({
  selectId = "topbar-organizer-select",
  fullWidth = false,
}: OrganizerTopBarSelectProps) {
  const { organizer, organizers, setOrganizer } = useOrganizer();

  return (
    <div
      className={
        fullWidth
          ? "space-y-[var(--space-1)]"
          : "flex shrink-0 items-center gap-[var(--space-2)]"
      }
    >
      <label
        htmlFor={selectId}
        className={`text-[var(--text-xs)] text-[var(--color-text-muted)] ${
          fullWidth ? "block font-bold" : "shrink-0"
        }`}
      >
        {UI_TEXT.tech.organizerLabel}
      </label>
      <div className={fullWidth ? "w-full" : "w-36 lg:w-44"}>
        <Select
          id={selectId}
          label={UI_TEXT.tech.organizerLabel}
          hideLabel
          placeholder={UI_TEXT.tech.organizerPlaceholder}
          value={organizer}
          onChange={(e) => setOrganizer(e.target.value)}
          className={
            organizer
              ? "border-[var(--color-brand-cyan)]/50 bg-[var(--color-surface-dark)]"
              : "border-[var(--color-warning)] bg-[var(--color-surface-dark)]"
          }
        >
          {organizers.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </Select>
      </div>
    </div>
  );
}

export interface TechShellProps {
  /** @deprecated Unused in top bar; kept optional for compatibility. */
  eventName?: string;
  roleLabel: string;
  organizers: string[];
  initialOrganizer: string;
  evaluationButton?: ReactNode;
  children: ReactNode;
}

function TechShellInner({
  roleLabel,
  evaluationButton,
  children,
}: Pick<TechShellProps, "roleLabel" | "evaluationButton" | "children">) {
  const pathname = usePathname();
  const router = useRouter();
  const { organizer } = useOrganizer();

  const resolvedRoleLabel = formatRoleLabel(roleLabel, UI_TEXT.tech.navTitle);

  useEffect(() => {
    if (process.env.NODE_ENV !== "production") {
      return;
    }
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    const prefetchNav = () => {
      for (const item of TECH_NAV_ITEMS) {
        router.prefetch(item.href);
      }
    };
    if (typeof win.requestIdleCallback === "function") {
      const id = win.requestIdleCallback(prefetchNav);
      return () => win.cancelIdleCallback?.(id);
    }
    const timer = setTimeout(prefetchNav, 150);
    return () => clearTimeout(timer);
  }, [router]);

  return (
    <div className="min-h-screen bg-[var(--color-background)]">
      <ShellTopBar
        homeHref="/tech/activities"
        maxWidthClass="max-w-5xl"
        roleBadge={resolvedRoleLabel}
        evaluationButton={evaluationButton}
        mobileMenuLabel="Organizer and account menu"
        mobileTriggerLabel={organizer || UI_TEXT.tech.organizerLabel}
        mobileTriggerWarning={!organizer}
        desktopRight={
          <>
            <OrganizerTopBarSelect selectId="topbar-organizer-select" />
            <LogoutButton />
          </>
        }
        mobileMenuContent={
          <div className="space-y-[var(--space-3)]">
            <Badge
              variant="muted"
              className="min-h-11 w-full justify-center px-[var(--space-3)] py-0 font-normal"
            >
              {resolvedRoleLabel}
            </Badge>
            <OrganizerTopBarSelect
              selectId="mobile-organizer-select"
              fullWidth
            />
            <LogoutButton className="w-full" />
          </div>
        }
      />

      <nav
        aria-label={UI_TEXT.tech.navTitle}
        className="border-b border-[var(--color-border-dark)] bg-[var(--color-surface-dark)]"
      >
        <div className="mx-auto flex w-full max-w-5xl items-center gap-[var(--space-2)] overflow-x-auto px-[var(--space-4)] py-[var(--space-2)] scrollbar-thin">
          {TECH_NAV_ITEMS.map((item) => {
            const active =
              pathname === item.href ||
              (item.href !== "/tech/ranking" &&
                pathname.startsWith(`${item.href}/`));
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                onMouseEnter={
                  process.env.NODE_ENV === "production"
                    ? () => router.prefetch(item.href)
                    : undefined
                }
                className={`min-h-10 shrink-0 inline-flex items-center rounded-[var(--radius-pill)] px-[var(--space-4)] py-[var(--space-1)] text-[var(--text-xs)] font-bold transition-colors ${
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

      <main className="mx-auto w-full max-w-5xl px-[var(--space-4)] py-[var(--space-5)]">
        {children}
      </main>
    </div>
  );
}

/**
 * Authenticated technical team shell for HackPoints.
 * Displays the 3-zone top bar and persistent organizer identity across all write operations.
 */
export function TechShell({
  roleLabel,
  organizers,
  initialOrganizer,
  evaluationButton,
  children,
}: TechShellProps) {
  return (
    <OrganizerProvider
      organizers={organizers}
      initialOrganizer={initialOrganizer}
    >
      <TechShellInner
        roleLabel={roleLabel}
        evaluationButton={evaluationButton}
      >
        {children}
      </TechShellInner>
    </OrganizerProvider>
  );
}
