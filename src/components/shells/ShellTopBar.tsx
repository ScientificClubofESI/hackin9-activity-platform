import type { ReactNode } from "react";
import Link from "next/link";
import {
  Badge,
  BrandLogo,
  PageContainer,
  type PageContainerVariant,
} from "@/components/ui";
import { PRODUCT_NAME } from "@/lib/brand";
import { HeaderMenu } from "./HeaderMenu";

export interface ShellTopBarProps {
  /** Destination when clicking the header brand logo (/team or /tech/activities). */
  homeHref: string;
  /** Quiet secondary badge label (e.g. team label or "Technical Team"). */
  roleBadge: string;
  /** Primary evaluation navigation button rendered in the middle zone. */
  evaluationButton?: ReactNode;
  /** Controls rendered on the right zone on desktop (md+). */
  desktopRight: ReactNode;
  /** Compact mobile menu contents rendered inside HeaderMenu below md. */
  mobileMenuContent: ReactNode;
  /** Optional compact status text shown on the mobile menu trigger (e.g. organizer name). */
  mobileTriggerLabel?: string;
  /** Optional warning border highlight for the mobile menu trigger. */
  mobileTriggerWarning?: boolean;
  /** Accessible label for the mobile menu trigger. */
  mobileMenuLabel?: string;
  /** Container width token variant matching the enclosing shell. */
  containerVariant?: PageContainerVariant;
}

/**
 * Shared top bar for TeamShell and TechShell:
 * - TeamShell uses 3 zones (left = logo link + quiet role badge, middle = Evaluation button, right = Logout / mobile menu).
 * - TechShell uses 2 balanced groups (left = logo link + quiet role badge, right = Organizer + Logout / mobile menu).
 */
export function ShellTopBar({
  homeHref,
  roleBadge,
  evaluationButton,
  desktopRight,
  mobileMenuContent,
  mobileTriggerLabel,
  mobileTriggerWarning = false,
  mobileMenuLabel = "Account and organizer menu",
  containerVariant = "fluid",
}: ShellTopBarProps) {
  return (
    <header className="border-b border-[var(--color-border-dark)] bg-[var(--color-surface-header)] backdrop-blur-md">
      <PageContainer
        variant={containerVariant}
        className="flex flex-nowrap items-center justify-between gap-[var(--space-2)] py-[var(--space-3)] md:gap-[var(--space-5)] lg:gap-[var(--space-6)]"
      >
        {/* Zone 1: Brand logo link + quiet secondary role badge */}
        <div className="flex min-w-0 shrink-0 items-center gap-[var(--space-3)]">
          <Link
            href={homeHref}
            aria-label={`${PRODUCT_NAME} home`}
            className="inline-flex min-h-11 shrink-0 items-center rounded-[var(--radius-sm)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-focus)]"
          >
            <BrandLogo variant="textual" height={24} />
          </Link>

          <Badge
            variant="muted"
            className="hidden min-h-11 shrink-0 whitespace-nowrap px-[var(--space-3)] py-0 font-normal md:inline-flex"
          >
            <span dir="auto">{roleBadge}</span>
          </Badge>
        </div>

        {/* Zone 2: Primary Evaluation action */}
        {evaluationButton ? (
          <div className="flex shrink-0 items-center">{evaluationButton}</div>
        ) : null}

        {/* Zone 3: Secondary right controls (desktop) or compact menu (mobile) */}
        <div className="flex shrink-0 items-center">
          <div className="hidden shrink-0 items-center gap-[var(--space-4)] md:flex">
            {desktopRight}
          </div>
          <div className="md:hidden">
            <HeaderMenu
              ariaLabel={mobileMenuLabel}
              triggerLabel={mobileTriggerLabel}
              triggerWarning={mobileTriggerWarning}
            >
              {mobileMenuContent}
            </HeaderMenu>
          </div>
        </div>
      </PageContainer>
    </header>
  );
}
