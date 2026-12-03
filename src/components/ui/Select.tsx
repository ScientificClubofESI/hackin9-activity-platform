import type { SelectHTMLAttributes, ReactNode } from "react";
import { useId } from "react";
import { ChevronDown } from "lucide-react";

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
        className="block text-[var(--text-sm)] font-bold text-[var(--color-text-primary)]"
      >
        {label}
      </label>
      <div className="relative">
        <select
          id={selectId}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy}
          className={`min-h-11 w-full appearance-none rounded-[var(--radius-control)] border bg-[var(--color-background)] py-2.5 pl-3.5 pr-10 text-[var(--text-sm)] text-[var(--color-text-primary)] disabled:cursor-not-allowed disabled:opacity-50 ${
            error
              ? "border-[var(--color-danger-border)]"
              : "border-[var(--color-border-dark)]"
          } ${className}`}
          {...rest}
        >
          {children}
        </select>
        <ChevronDown
          className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-text-muted)]"
          aria-hidden="true"
        />
      </div>
      {hint ? (
        <p id={hintId} className="text-[var(--text-xs)] text-[var(--color-text-muted)]">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p
          id={errorId}
          role="alert"
          className="text-[var(--text-xs)] font-bold text-[var(--color-danger-border)]"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}
