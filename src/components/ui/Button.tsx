import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Spinner } from "./Spinner";

export type ButtonVariant = "primary" | "secondary" | "danger" | "ghost";
export type ButtonSize = "sm" | "md" | "lg";
export type ButtonShape = "pill" | "control";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  shape?: ButtonShape;
  loading?: boolean;
  children: ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    "bg-[var(--color-brand-cyan)] text-[var(--color-text-dark)] border border-transparent hover:brightness-95",
  secondary:
    "bg-[var(--color-surface-dark)] text-[var(--color-text-primary)] border border-[var(--color-border-strong)] hover:bg-[var(--color-surface-hover)]",
  danger:
    "bg-[var(--color-danger)] text-[var(--color-brand-white)] border border-transparent hover:brightness-110",
  ghost:
    "bg-transparent text-[var(--color-text-muted)] border border-transparent hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]",
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: "min-h-10 px-4 py-2 text-[var(--text-xs)]",
  md: "min-h-11 px-5 py-2.5 text-[var(--text-sm)]",
  lg: "min-h-12 px-6 py-3 text-[var(--text-base)]",
};

const SHAPE_CLASSES: Record<ButtonShape, string> = {
  pill: "rounded-[var(--radius-pill)]",
  control: "rounded-[var(--radius-control)]",
};

export function Button({
  variant = "primary",
  size = "md",
  shape = "pill",
  loading = false,
  disabled,
  className = "",
  type = "button",
  children,
  ...rest
}: ButtonProps) {
  const isDisabled = Boolean(disabled || loading);

  return (
    <button
      type={type}
      disabled={isDisabled}
      className={`inline-flex items-center justify-center gap-2 font-bold transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${SHAPE_CLASSES[shape]} ${className}`}
      {...rest}
    >
      {loading ? (
        <Spinner
          size="sm"
          className={
            variant === "primary"
              ? "text-[var(--color-text-dark)]"
              : "text-[var(--color-text-primary)]"
          }
        />
      ) : null}
      <span className="inline-flex items-center gap-2">{children}</span>
    </button>
  );
}
