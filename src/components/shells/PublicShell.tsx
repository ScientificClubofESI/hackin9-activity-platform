import type { ReactNode } from "react";
import { BrandLogo, PageContainer } from "@/components/ui";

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
    <div className="flex min-h-screen flex-col bg-transparent">
      <header className="border-b border-[var(--color-border-dark)] bg-[var(--color-surface-header)] backdrop-blur-md">
        <PageContainer
          variant="narrow"
          className={`flex items-center py-[var(--space-4)] ${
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
        </PageContainer>
      </header>

      <PageContainer
        as="main"
        variant="narrow"
        className="flex flex-1 flex-col justify-center py-[var(--space-6)]"
      >
        {children}
      </PageContainer>
    </div>
  );
}
