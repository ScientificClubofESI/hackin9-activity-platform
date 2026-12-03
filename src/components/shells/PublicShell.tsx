import type { ReactNode } from "react";
import { BrandLogo } from "@/components/ui";

export interface PublicShellProps {
  evaluationButton?: ReactNode;
  children: ReactNode;
}

/**
 * Minimal unauthenticated shell: top bar displays the unmodified brand logo
 * aligned with the main content column (optional evaluationButton for non-access public screens).
 */
export function PublicShell({ evaluationButton, children }: PublicShellProps) {
  return (
    <div className="flex min-h-screen flex-col bg-[var(--color-background)]">
      <header className="border-b border-[var(--color-border-dark)] bg-[var(--color-background)]">
        <div className="mx-auto flex w-full max-w-md items-center justify-between gap-3 px-4 py-3">
          <div className="inline-flex min-h-11 items-center">
            <BrandLogo variant="textual" height={28} />
          </div>
          {evaluationButton ? (
            <div className="flex items-center">{evaluationButton}</div>
          ) : null}
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-8">
        {children}
      </main>
    </div>
  );
}
