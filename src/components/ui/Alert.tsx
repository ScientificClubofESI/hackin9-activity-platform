import type { ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Info } from "lucide-react";

export type AlertVariant = "info" | "success" | "error";

export interface AlertProps {
  variant?: AlertVariant;
  children: ReactNode;
  className?: string;
}

const ALERT_STYLES: Record<
  AlertVariant,
  { container: string; icon: typeof Info; role: "status" | "alert" }
> = {
  info: {
    container:
      "border-[var(--color-border-dark)] bg-[var(--color-surface-dark)] text-[var(--color-text-muted)]",
    icon: Info,
    role: "status",
  },
  success: {
    container:
      "border-[var(--color-brand-cyan)]/50 bg-[var(--color-cyan-tint)] text-[var(--color-text-primary)]",
    icon: CheckCircle2,
    role: "status",
  },
  error: {
    container:
      "border-[var(--color-brand-cyan)] bg-[var(--color-background)] text-[var(--color-text-primary)]",
    icon: AlertTriangle,
    role: "alert",
  },
};

export function Alert({ variant = "info", children, className = "" }: AlertProps) {
  const config = ALERT_STYLES[variant];
  const Icon = config.icon;

  return (
    <div
      role={config.role}
      className={`flex items-start gap-2.5 rounded-[var(--radius-md)] border px-3.5 py-3 text-sm ${config.container} ${className}`}
    >
      <Icon
        className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-brand-cyan)]"
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
