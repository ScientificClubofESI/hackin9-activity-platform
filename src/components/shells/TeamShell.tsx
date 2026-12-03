import type { ReactNode } from "react";
import { Badge, BrandLogo } from "@/components/ui";
import { PRODUCT_NAME } from "@/lib/brand";
import { LogoutButton } from "./LogoutButton";

export interface TeamShellProps {
  eventName: string;
  teamLabel: string;
  evaluationButton?: ReactNode;
  children: ReactNode;
}

/**
 * Authenticated team shell for HackPoints.
 * Displays the compact Evaluation button inside the top header beside Logout.
 */
export function TeamShell({
  eventName,
  teamLabel,
  evaluationButton,
  children,
}: TeamShellProps) {
  return (
    <div className="min-h-screen bg-[var(--color-background)]">
      <header className="border-b border-[var(--color-border-dark)] bg-[var(--color-background)]">
        <div className="mx-auto flex w-full max-w-4xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <BrandLogo variant="textual" height={26} />
            <div className="hidden h-5 w-px bg-[var(--color-border-dark)] sm:block" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="truncate text-[var(--text-sm)] font-bold text-[var(--color-text-primary)]">
                  {`${PRODUCT_NAME} · ${eventName}`}
                </span>
                <Badge variant="blue">{teamLabel}</Badge>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {evaluationButton}
            <LogoutButton />
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl px-4 py-6">{children}</main>
    </div>
  );
}
