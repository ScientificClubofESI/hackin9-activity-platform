import type { ReactNode } from "react";
import { Badge, BrandLogo } from "@/components/ui";
import { PRODUCT_NAME } from "@/lib/brand";

export interface PublicShellProps {
  eventName: string;
  evaluationButton?: ReactNode;
  children: ReactNode;
}

/**
 * Shell for unauthenticated HackPoints access screens.
 */
export function PublicShell({
  eventName,
  evaluationButton,
  children,
}: PublicShellProps) {
  return (
    <div className="flex min-h-screen flex-col bg-[var(--color-background)]">
      <header className="border-b border-[var(--color-border-dark)] bg-[var(--color-background)]">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-3 px-4 py-3.5">
          <div className="flex items-center gap-3">
            <BrandLogo variant="textual" height={28} />
            <span className="hidden text-[var(--text-sm)] font-bold text-[var(--color-text-primary)] sm:inline">
              {PRODUCT_NAME}
            </span>
          </div>
          <div className="flex items-center gap-2.5">
            {evaluationButton}
            <Badge variant="cyan">{eventName}</Badge>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-8">
        {children}
      </main>
    </div>
  );
}
