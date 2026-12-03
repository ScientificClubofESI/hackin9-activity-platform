"use client";

import {
  useLayoutEffect,
  useRef,
  type ButtonHTMLAttributes,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { Spinner } from "./Spinner";

export type ButtonVariant = "primary" | "secondary" | "danger" | "ghost";
export type ButtonSize = "sm" | "md" | "lg";
export type ButtonShape = "pill" | "control";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  shape?: ButtonShape;
  loading?: boolean;
  loadingText?: string;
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
  loadingText,
  disabled,
  className = "",
  type = "button",
  style,
  onClick,
  onKeyDown,
  children,
  ...rest
}: ButtonProps) {
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const idleWidthRef = useRef<number | null>(null);

  const isBlocked = Boolean(disabled || loading);
  const isDisabledOnly = Boolean(disabled && !loading);

  useLayoutEffect(() => {
    const el = buttonRef.current;
    if (!el) return;
    if (!loading) {
      el.style.minWidth = style?.minWidth ? String(style.minWidth) : "";
      const width = el.offsetWidth;
      if (width > 0) {
        idleWidthRef.current = width;
      }
    } else if (!style?.minWidth && idleWidthRef.current && idleWidthRef.current > 0) {
      el.style.minWidth = `${idleWidthRef.current}px`;
    }
  }, [loading, style?.minWidth]);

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

  const stateClasses = loading
    ? "cursor-wait"
    : isDisabledOnly
      ? "cursor-not-allowed opacity-50"
      : "cursor-pointer";

  return (
    <button
      ref={buttonRef}
      type={loading ? "button" : type}
      disabled={isDisabledOnly}
      aria-busy={loading ? "true" : undefined}
      aria-disabled={isBlocked ? "true" : undefined}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      style={style}
      className={`inline-flex items-center justify-center gap-2 whitespace-nowrap font-bold transition-colors ${stateClasses} ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${SHAPE_CLASSES[shape]} ${className}`}
      {...rest}
    >
      {loading ? (
        <Spinner
          size="sm"
          label={loadingText ?? "Loading"}
          className={
            variant === "primary"
              ? "text-[var(--color-text-dark)]"
              : "text-[var(--color-text-primary)]"
          }
        />
      ) : null}
      <span className="inline-flex items-center gap-2">
        {loading && loadingText ? loadingText : children}
      </span>
    </button>
  );
}
