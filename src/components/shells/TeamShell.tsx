import type { ReactNode } from "react";
import { Badge, PageContainer } from "@/components/ui";
import { LogoutButton } from "./LogoutButton";
import { ShellTopBar } from "./ShellTopBar";

export interface TeamShellProps {
  /** @deprecated Unused in top bar; kept optional for compatibility. */
  eventName?: string;
  teamLabel: string;
  evaluationButton?: ReactNode;
  children: ReactNode;
}

/**
 * Authenticated team shell for HackPoints.
 * Displays a simplified 3-zone header: logo link + quiet team badge, Evaluation button, and Logout / mobile menu.
 */
export function TeamShell({
  teamLabel,
  evaluationButton,
  children,
}: TeamShellProps) {
  return (
    <div className="min-h-screen bg-[var(--color-background)]">
      <ShellTopBar
        homeHref="/team"
        containerVariant="fluid"
        roleBadge={teamLabel}
        evaluationButton={evaluationButton}
        desktopRight={<LogoutButton />}
        mobileMenuLabel="Team menu"
        mobileMenuContent={
          <div className="space-y-[var(--space-3)]">
            <Badge
              variant="muted"
              className="min-h-11 w-full justify-center px-[var(--space-3)] py-0 font-normal"
            >
              <span dir="auto">{teamLabel}</span>
            </Badge>
            <LogoutButton className="w-full" />
          </div>
        }
      />

      <PageContainer as="main" variant="fluid" className="py-[var(--space-5)]">
        {children}
      </PageContainer>
    </div>
  );
}
