import type { ReactNode } from "react";
import { Inbox } from "lucide-react";

export interface EmptyStateProps {
  title: string;
  description?: string;
  icon?: ReactNode;
  action?: ReactNode;
}

export function EmptyState({
  title,
  description,
  icon,
  action,
}: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center rounded-[var(--radius-md)] border border-dashed border-[var(--color-border-dark)] bg-[var(--color-surface-control)] px-6 py-10 text-center">
      <div className="mb-3 text-[var(--color-brand-cyan)]">
        {icon ?? <Inbox className="h-7 w-7" aria-hidden="true" />}
      </div>
      <p className="text-[var(--text-base)] font-bold text-[var(--color-text-primary)]">
        {title}
      </p>
      {description ? (
        <p className="mt-1 max-w-[var(--layout-prose-max)] text-[var(--text-sm)] text-[var(--color-text-muted)]">
          {description}
        </p>
      ) : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}
