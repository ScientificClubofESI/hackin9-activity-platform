"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { MessageSquare } from "lucide-react";
import type { EvaluationClientConfig } from "@/lib/evaluations/validation";
import { formatTeamLabel } from "@/lib/formatters";
import {
  useEvaluationWindow,
  type CurrentEvaluationResponse,
} from "./shared";

export interface EvaluationBarProps {
  /** Destination route for participant/public evaluation (defaults to /evaluate). */
  href?: string;
  config: EvaluationClientConfig;
  /** Optional static preview override for /dev/design or unit tests. */
  previewState?: CurrentEvaluationResponse;
}

/**
 * Compact header link button showing live presentation evaluation status
 * for TeamShell and public pages.
 * Always clickable regardless of whether an evaluation window is open, and
 * uses only the public /api/evaluations/current endpoint + Realtime updates.
 */
export function EvaluationBar({
  href = "/evaluate",
  config,
  previewState,
}: EvaluationBarProps) {
  const pathname = usePathname();
  const { current } = useEvaluationWindow({
    enabled: config.enabled,
    initialState: previewState ?? { state: "closed" },
    previewMode: previewState !== undefined,
  });

  if (!config.enabled) {
    return null;
  }

  const isOpen = current.state === "open";
  const isActive =
    pathname === href ||
    (href !== "/" && pathname.startsWith(`${href}/`));

  const stateClasses = isOpen
    ? "bg-[var(--color-brand-cyan)] [background-image:var(--gradient-cta)] text-[var(--color-text-dark)] border border-[var(--color-brand-cyan)]/40 shadow-[var(--shadow-cyan-glow)] hover:brightness-105"
    : isActive
      ? "border border-[var(--color-brand-cyan)] bg-[var(--color-surface-hover)] text-[var(--color-brand-cyan)]"
      : "border border-[var(--color-border-strong)] bg-[var(--color-surface-dark)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]";

  return (
    <Link
      href={href}
      aria-current={isActive ? "page" : undefined}
      className={`inline-flex min-h-11 max-w-full shrink-0 items-center gap-[var(--space-2)] whitespace-nowrap rounded-[var(--radius-pill)] px-[var(--space-3)] py-[var(--space-2)] text-[var(--text-xs)] font-bold transition-colors sm:px-[var(--space-4)] ${stateClasses}`}
    >
      {isOpen ? (
        <>
          <span
            aria-hidden="true"
            className="h-2 w-2 shrink-0 rounded-full bg-[var(--color-text-dark)]"
          />
          <span
            dir="auto"
            className="max-w-[96px] truncate sm:max-w-[160px] lg:max-w-none"
          >
            {`Open: ${formatTeamLabel(current.team.number, current.team.name)}`}
          </span>
        </>
      ) : (
        <>
          <MessageSquare className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Evaluation</span>
        </>
      )}
    </Link>
  );
}
