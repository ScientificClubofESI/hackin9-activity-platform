"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { MessageSquare } from "lucide-react";
import type { EvaluationClientConfig } from "@/lib/evaluations/validation";
import { formatTeamLabel } from "@/lib/formatters";
import {
  useLiveEvaluationWindow,
  type CurrentEvaluationResponse,
} from "./shared";

export interface EvaluationBarProps {
  /** Static route destination chosen by the enclosing shell (/evaluate or /tech/evaluations). */
  href: string;
  config: EvaluationClientConfig;
  /** Optional static preview override for /dev/design or unit tests. */
  previewState?: CurrentEvaluationResponse;
}

/**
 * Compact header link button showing live presentation evaluation status.
 * Always clickable regardless of whether an evaluation window is open, and
 * uses only the public /api/evaluations/current endpoint + Realtime updates.
 */
export function EvaluationBar({
  href,
  config,
  previewState,
}: EvaluationBarProps) {
  const pathname = usePathname();
  const current = useLiveEvaluationWindow({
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
    ? "bg-[var(--color-brand-cyan)] text-[var(--color-text-dark)] border border-transparent hover:brightness-95"
    : isActive
      ? "border border-[var(--color-brand-cyan)] bg-[var(--color-surface-hover)] text-[var(--color-brand-cyan)]"
      : "border border-[var(--color-border-strong)] bg-[var(--color-surface-dark)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]";

  return (
    <Link
      href={href}
      aria-current={isActive ? "page" : undefined}
      className={`inline-flex min-h-11 max-w-full shrink-0 items-center gap-2 whitespace-nowrap rounded-[var(--radius-pill)] px-3.5 py-2 text-[var(--text-xs)] font-bold transition-colors sm:px-4 ${stateClasses}`}
    >
      {isOpen ? (
        <>
          <span
            aria-hidden="true"
            className="h-2 w-2 shrink-0 rounded-full bg-[var(--color-text-dark)]"
          />
          <span className="truncate max-w-[140px] sm:max-w-none">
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
