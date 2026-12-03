import type { SelectHTMLAttributes, ReactNode } from "react";
import { useId } from "react";

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
}

export function Select({
  label,
  hint,
  error,
  id,
  className = "",
  children,
  ...rest
}: SelectProps) {
  const generatedId = useId();
  const selectId = id ?? generatedId;
  const errorId = `${selectId}-error`;
  const hintId = `${selectId}-hint`;

  const describedBy =
    [error ? errorId : null, hint ? hintId : null].filter(Boolean).join(" ") ||
    undefined;

  return (
    <div className="space-y-1.5">
      <label
        htmlFor={selectId}
        className="block text-sm font-bold text-[var(--color-text-primary)]"
      >
        {label}
      </label>
      <select
        id={selectId}
        aria-invalid={Boolean(error)}
        aria-describedby={describedBy}
        className={`min-h-11 w-full rounded-[var(--radius-control)] border bg-[var(--color-background)] px-3.5 py-2.5 text-sm text-[var(--color-text-primary)] ${
          error
            ? "border-[var(--color-brand-cyan)]"
            : "border-[var(--color-border-dark)]"
        } ${className}`}
        {...rest}
      >
        {children}
      </select>
      {hint ? (
        <p id={hintId} className="text-xs text-[var(--color-text-muted)]">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p
          id={errorId}
          role="alert"
          className="text-xs font-bold text-[var(--color-brand-cyan)]"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}
