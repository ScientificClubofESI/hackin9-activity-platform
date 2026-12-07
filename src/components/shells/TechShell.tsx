"use client";

import { useEffect, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { X } from "lucide-react";
import {
  useEvaluationWindow,
  type CurrentEvaluationResponse,
} from "@/components/evaluation/shared";
import { Alert, Badge, PageContainer, Select } from "@/components/ui";
import { validateFreeOrganizerName } from "@/lib/activities/organizerValidation";
import {
  OrganizerProvider,
  useOrganizer,
  type OrganizerSelectionKind,
} from "@/components/tech/OrganizerContext";
import { formatRoleLabel, formatTeamLabel } from "@/lib/formatters";
import { UI_TEXT } from "@/lib/i18n";
import { LogoutButton } from "./LogoutButton";
import { ShellTopBar } from "./ShellTopBar";

const TECH_NAV_ITEMS = [
  { href: "/tech/activities", label: UI_TEXT.tech.nav.activities },
  { href: "/tech/teams", label: UI_TEXT.tech.nav.teams },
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
  const {
    organizer,
    organizers,
    selectValue,
    savingOrganizer,
    feedback,
    setOrganizerSelection,
  } = useOrganizer();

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
      <div className={fullWidth ? "w-full" : "w-44 lg:w-52"}>
        <Select
          id={selectId}
          label={UI_TEXT.tech.organizerLabel}
          hideLabel
          compact
          disabled={savingOrganizer}
          allowOther
          otherLabel="Other..."
          otherPlaceholder="Organizer name"
          otherMaxLength={40}
          otherValidate={(raw) => {
            const check = validateFreeOrganizerName(raw);
            return check.ok ? null : check.error;
          }}
          placeholder={UI_TEXT.tech.organizerPlaceholder}
          value={selectValue}
          onChange={setOrganizerSelection}
          className={
            feedback?.variant === "error"
              ? "border-[var(--color-danger-border)] bg-[var(--color-surface-dark)]"
              : organizer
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
  roleLabel: string;
  organizers: string[];
  initialOrganizer: string;
  initialOrganizerKind?: OrganizerSelectionKind;
  /** Whether live presentation evaluations are enabled in config. */
  evaluationEnabled?: boolean;
  /** Optional preview state for /dev/design or unit tests. */
  previewEvaluationState?: CurrentEvaluationResponse;
  children: ReactNode;
}

export interface TechNavProps {
  evaluationEnabled?: boolean;
  previewEvaluationState?: CurrentEvaluationResponse;
}

/**
 * Horizontal navigation row for TechShell. Reaches presentation evaluations strictly
 * via the "Evaluations" tab, showing a static dot + "Open: Team X" hint while open.
 */
export function TechNav({
  evaluationEnabled = true,
  previewEvaluationState,
}: TechNavProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { current: evalWindow } = useEvaluationWindow({
    enabled: evaluationEnabled,
    initialState: previewEvaluationState ?? { state: "closed" },
    previewMode: previewEvaluationState !== undefined,
  });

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
    <nav
      aria-label={UI_TEXT.tech.navTitle}
      className="border-b border-[var(--color-border-dark)] bg-[var(--color-surface-header)] backdrop-blur-md"
    >
      <PageContainer
        className="flex items-center gap-[var(--space-2)] overflow-x-auto py-[var(--space-2)] scrollbar-thin"
      >
        {TECH_NAV_ITEMS.map((item) => {
          const active =
            pathname === item.href ||
            (item.href !== "/tech/ranking" &&
              pathname.startsWith(`${item.href}/`));
          const isEvaluationsTab = item.href === "/tech/evaluations";
          const showOpenHint =
            isEvaluationsTab &&
            evaluationEnabled &&
            evalWindow.state === "open";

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
              className={`min-h-10 shrink-0 inline-flex items-center gap-[var(--space-2)] whitespace-nowrap rounded-[var(--radius-pill)] px-[var(--space-4)] py-[var(--space-1)] text-[var(--text-xs)] font-bold transition-colors ${
                active
                  ? "bg-[var(--color-brand-cyan)] [background-image:var(--gradient-cta)] text-[var(--color-text-dark)] shadow-[var(--shadow-cyan-glow)]"
                  : "text-[var(--color-text-muted)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)]"
              }`}
            >
              <span>{item.label}</span>
              {showOpenHint ? (
                <>
                  <span
                    aria-hidden="true"
                    className={`h-2 w-2 shrink-0 rounded-full ${
                      active
                        ? "bg-[var(--color-text-dark)]"
                        : "bg-[var(--color-brand-cyan)]"
                    }`}
                  />
                  <span
                    className={
                      active
                        ? "text-[var(--color-text-dark)]"
                        : "text-[var(--color-brand-cyan)]"
                    }
                  >
                    {`Open: ${formatTeamLabel(
                      evalWindow.team.number,
                      evalWindow.team.name,
                    )}`}
                  </span>
                </>
              ) : null}
            </Link>
          );
        })}
      </PageContainer>
    </nav>
  );
}

function TechShellInner({
  roleLabel,
  evaluationEnabled = true,
  previewEvaluationState,
  children,
}: Pick<
  TechShellProps,
  "roleLabel" | "evaluationEnabled" | "previewEvaluationState" | "children"
>) {
  const { organizer, feedback, clearFeedback } = useOrganizer();
  const resolvedRoleLabel = formatRoleLabel(roleLabel, UI_TEXT.tech.navTitle);

  return (
    <div className="min-h-screen bg-transparent">
      <ShellTopBar
        homeHref="/tech/activities"
        containerVariant="fluid"
        roleBadge={resolvedRoleLabel}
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

      <TechNav
        evaluationEnabled={evaluationEnabled}
        previewEvaluationState={previewEvaluationState}
      />

      <PageContainer as="main" variant="fluid" className="py-[var(--space-5)]">
        {feedback ? (
          <Alert
            variant={feedback.variant}
            className="mb-[var(--space-4)] items-center justify-between"
          >
            <div className="flex items-center justify-between gap-[var(--space-3)]">
              <span dir="auto">{feedback.message}</span>
              <button
                type="button"
                aria-label="Dismiss message"
                onClick={clearFeedback}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--radius-sm)] text-[var(--color-text-muted)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)] cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </Alert>
        ) : null}
        {children}
      </PageContainer>
    </div>
  );
}

/**
 * Authenticated technical team shell for HackPoints.
 * Displays the balanced left/right top bar (no top-bar Evaluation button) and
 * reaches evaluations strictly through the Evaluations navigation tab.
 */
export function TechShell({
  roleLabel,
  organizers,
  initialOrganizer,
  initialOrganizerKind = "listed",
  evaluationEnabled = true,
  previewEvaluationState,
  children,
}: TechShellProps) {
  const router = useRouter();

  return (
    <OrganizerProvider
      organizers={organizers}
      initialOrganizer={initialOrganizer}
      initialOrganizerKind={initialOrganizerKind}
      onOrganizersUpdated={() => router.refresh()}
    >
      <TechShellInner
        roleLabel={roleLabel}
        evaluationEnabled={evaluationEnabled}
        previewEvaluationState={previewEvaluationState}
      >
        {children}
      </TechShellInner>
    </OrganizerProvider>
  );
}
