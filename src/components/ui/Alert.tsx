import type { ReactNode } from "react";
import { AlertCircle, AlertTriangle, CheckCircle2, Info } from "lucide-react";

export type AlertVariant = "info" | "success" | "warning" | "error";

export interface AlertProps {
  variant?: AlertVariant;
  children: ReactNode;
  className?: string;
}

const ALERT_STYLES: Record<
  AlertVariant,
  {
    container: string;
    iconClass: string;
    icon: typeof Info;
    role: "status" | "alert";
  }
> = {
  info: {
    container:
      "border-[var(--color-border-dark)] bg-[var(--color-surface-control)] text-[var(--color-text-muted)]",
    iconClass: "text-[var(--color-brand-cyan)]",
    icon: Info,
    role: "status",
  },
  success: {
    container:
      "border-[var(--color-success)]/50 bg-[var(--color-success-tint)] text-[var(--color-text-primary)]",
    iconClass: "text-[var(--color-success)]",
    icon: CheckCircle2,
    role: "status",
  },
  warning: {
    container:
      "border-[var(--color-warning)]/50 bg-[var(--color-warning-tint)] text-[var(--color-text-primary)]",
    iconClass: "text-[var(--color-warning)]",
    icon: AlertTriangle,
    role: "status",
  },
  error: {
    container:
      "border-[var(--color-danger-border)] bg-[var(--color-danger-tint)] text-[var(--color-text-primary)]",
    iconClass: "text-[var(--color-danger-border)]",
    icon: AlertCircle,
    role: "alert",
  },
};

export function Alert({ variant = "info", children, className = "" }: AlertProps) {
  const config = ALERT_STYLES[variant];
  const Icon = config.icon;

  return (
    <div
      role={config.role}
      className={`flex items-start gap-2.5 rounded-[var(--radius-md)] border px-3.5 py-3 text-[var(--text-sm)] ${config.container} ${className}`}
    >
      <Icon
        className={`mt-0.5 h-4 w-4 shrink-0 ${config.iconClass}`}
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
