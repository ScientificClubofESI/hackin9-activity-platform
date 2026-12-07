"use client";

import type {
  ButtonHTMLAttributes,
  KeyboardEvent,
  MouseEvent,
  ReactNode,
  Ref,
} from "react";

export type ButtonVariant = "primary" | "secondary" | "danger" | "ghost";
export type ButtonSize = "sm" | "md" | "lg";
export type ButtonShape = "pill" | "control";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  shape?: ButtonShape;
  loading?: boolean;
  /**
   * @deprecated Buttons do not render inline spinners or swap label text;
   * the top progress bar indicates in-flight requests globally.
   */
  loadingText?: string;
  ref?: Ref<HTMLButtonElement>;
  children: ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    "bg-[var(--color-brand-cyan)] [background-image:var(--gradient-cta)] text-[var(--color-text-dark)] border border-[var(--color-brand-cyan)]/40 shadow-[var(--shadow-cyan-glow)] hover:brightness-105",
  secondary:
    "bg-[var(--color-surface-dark)] text-[var(--color-text-primary)] border border-[var(--color-border-strong)] hover:bg-[var(--color-surface-hover)] hover:border-[var(--color-brand-sky)]/60",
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
  loadingText: _loadingText,
  disabled,
  className = "",
  type = "button",
  style,
  onClick,
  onKeyDown,
  ref,
  children,
  ...rest
}: ButtonProps) {
  void _loadingText;
  const isBlocked = Boolean(disabled || loading);

  function handleClick(e: MouseEvent<HTMLButtonElement>) {
    if (isBlocked) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    onClick?.(e);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
    if (isBlocked && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    onKeyDown?.(e);
  }

  const stateClasses = isBlocked
    ? loading
      ? "cursor-wait opacity-75"
      : "cursor-not-allowed opacity-50"
    : "cursor-pointer";

  return (
    <button
      ref={ref}
      type={loading ? "button" : type}
      disabled={isBlocked}
      aria-busy={loading ? "true" : undefined}
      aria-disabled={isBlocked ? "true" : undefined}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      style={style}
      className={`inline-flex items-center justify-center gap-2 whitespace-nowrap font-bold transition-colors ${stateClasses} ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${SHAPE_CLASSES[shape]} ${className}`}
      {...rest}
    >
      <span className="inline-flex items-center gap-2">{children}</span>
    </button>
  );
}
