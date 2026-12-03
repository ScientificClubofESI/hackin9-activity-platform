import type { HTMLAttributes, ReactNode } from "react";

export type BadgeVariant = "neutral" | "cyan" | "blue" | "muted";

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
  children: ReactNode;
}

const BADGE_CLASSES: Record<BadgeVariant, string> = {
  neutral:
    "border border-[var(--color-border-dark)] bg-[var(--color-background)] text-[var(--color-text-primary)]",
  cyan: "border border-[var(--color-brand-cyan)]/40 bg-[var(--color-cyan-tint)] text-[var(--color-brand-cyan)]",
  blue: "border border-[var(--color-brand-blue)]/50 bg-[var(--color-blue-tint)] text-[var(--color-brand-white)]",
  muted:
    "border border-[var(--color-border-dark)] bg-transparent text-[var(--color-text-muted)]",
};

export function Badge({
  variant = "neutral",
  className = "",
  children,
  ...rest
}: BadgeProps) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] px-2.5 py-0.5 text-xs font-bold ${BADGE_CLASSES[variant]} ${className}`}
      {...rest}
    >
      {children}
    </span>
  );
}
