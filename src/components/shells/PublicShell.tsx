import type { ReactNode } from "react";
import { BrandLogo } from "@/components/ui";

export interface PublicShellProps {
  evaluationButton?: ReactNode;
  children: ReactNode;
}

/**
 * Unauthenticated shell: centers the unmodified BrandLogo directly on the page's
 * vertical axis using the exact same centered container width and padding as main content.
 */
export function PublicShell({ evaluationButton, children }: PublicShellProps) {
  return (
    <div className="flex min-h-screen flex-col bg-[var(--color-background)]">
      <header className="border-b border-[var(--color-border-dark)] bg-[var(--color-background)]">
        <div
          className={`mx-auto flex w-full max-w-md items-center px-[var(--space-4)] py-[var(--space-4)] ${
            evaluationButton
              ? "justify-between gap-[var(--space-3)]"
              : "justify-center"
          }`}
        >
          <div className="inline-flex min-h-11 shrink-0 items-center justify-center">
            <BrandLogo variant="textual" height={28} />
          </div>
          {evaluationButton ? (
            <div className="flex shrink-0 items-center">{evaluationButton}</div>
          ) : null}
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-[var(--space-4)] py-[var(--space-6)]">
        {children}
      </main>
    </div>
  );
}
