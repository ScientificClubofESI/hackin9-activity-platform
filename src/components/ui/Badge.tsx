import type { HTMLAttributes, ReactNode } from "react";

export type BadgeVariant =
  | "neutral"
  | "cyan"
  | "blue"
  | "muted"
  | "open"
  | "upcoming"
  | "closed"
  | "success"
  | "warning"
  | "danger";

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
  children: ReactNode;
}

const BADGE_CLASSES: Record<BadgeVariant, string> = {
  neutral:
    "border border-[var(--color-border-dark)] bg-[var(--color-surface-control)] text-[var(--color-text-primary)]",
  cyan: "border border-[var(--color-brand-cyan)]/40 bg-[var(--color-cyan-tint)] text-[var(--color-brand-cyan)]",
  open: "border border-[var(--color-success)]/45 bg-[var(--color-success-tint)] text-[var(--color-success)]",
  success:
    "border border-[var(--color-success)]/45 bg-[var(--color-success-tint)] text-[var(--color-success)]",
  blue: "border border-[var(--color-brand-sky)]/50 bg-[var(--color-blue-tint)] text-[var(--color-brand-white)]",
  upcoming:
    "border border-[var(--color-brand-sky)]/50 bg-[var(--color-blue-tint)] text-[var(--color-brand-white)]",
  muted:
    "border border-[var(--color-border-dark)] bg-transparent text-[var(--color-text-muted)]",
  closed:
    "border border-[var(--color-border-dark)] bg-[var(--color-surface-control)] text-[var(--color-text-muted)]",
  warning:
    "border border-[var(--color-warning)]/45 bg-[var(--color-warning-tint)] text-[var(--color-warning)]",
  danger:
    "border border-[var(--color-danger-border)]/50 bg-[var(--color-danger-tint)] text-[var(--color-text-primary)]",
};

export function Badge({
  variant = "neutral",
  className = "",
  children,
  ...rest
}: BadgeProps) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] px-2.5 py-0.5 text-[var(--text-xs)] font-bold ${BADGE_CLASSES[variant]} ${className}`}
      {...rest}
    >
      {children}
    </span>
  );
}
