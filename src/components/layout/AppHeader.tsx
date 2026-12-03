"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { LogOut } from "lucide-react";
import { Badge, BrandLogo, Button } from "@/components/ui";
import { UI_TEXT } from "@/lib/i18n";

export interface AppHeaderProps {
  eventName: string;
  roleLabel: string;
  subtitle?: string;
}

export function AppHeader({ eventName, roleLabel, subtitle }: AppHeaderProps) {
  const router = useRouter();
  const [loggingOut, setLoggingOut] = useState(false);

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      router.push("/");
      router.refresh();
    } finally {
      setLoggingOut(false);
    }
  }

  return (
    <header className="border-b border-[var(--color-border-dark)] bg-[var(--color-background)]">
      <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-3 px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <BrandLogo variant="textual" height={26} />
          <div className="hidden h-5 w-px bg-[var(--color-border-dark)] sm:block" />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="truncate text-sm font-bold text-[var(--color-text-primary)]">
                {eventName}
              </span>
              <Badge variant="blue">{roleLabel}</Badge>
            </div>
            {subtitle ? (
              <p className="truncate text-xs text-[var(--color-text-muted)]">
                {subtitle}
              </p>
            ) : null}
          </div>
        </div>

        <Button
          variant="secondary"
          size="sm"
          onClick={handleLogout}
          loading={loggingOut}
        >
          <LogOut className="h-4 w-4" aria-hidden="true" />
          <span>{UI_TEXT.common.logout}</span>
        </Button>
      </div>
    </header>
  );
}
