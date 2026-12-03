import type { ReactNode } from "react";
import { Badge, BrandLogo } from "@/components/ui";

export interface PublicShellProps {
  eventName: string;
  children: ReactNode;
}

/**
 * Shell for unauthenticated access screens.
 * Intentionally omits the live evaluation bar slot.
 */
export function PublicShell({ eventName, children }: PublicShellProps) {
  return (
    <div className="flex min-h-screen flex-col bg-[var(--color-background)]">
      <header className="border-b border-[var(--color-border-dark)] bg-[var(--color-background)]">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-3 px-4 py-3.5">
          <BrandLogo variant="textual" height={28} />
          <Badge variant="cyan">{eventName}</Badge>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-8">
        {children}
      </main>
    </div>
  );
}
