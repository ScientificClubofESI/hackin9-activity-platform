import type { InputHTMLAttributes, ReactNode, Ref } from "react";
import { useId } from "react";

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  labelAddon?: ReactNode;
  hint?: string;
  error?: string;
  success?: string;
  ref?: Ref<HTMLInputElement>;
}

export function Input({
  label,
  labelAddon,
  hint,
  error,
  success,
  id,
  ref,
  className = "",
  ...rest
}: InputProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const errorId = `${inputId}-error`;
  const hintId = `${inputId}-hint`;
  const successId = `${inputId}-success`;

  const describedBy =
    [
      error ? errorId : null,
      success ? successId : null,
      hint ? hintId : null,
    ]
      .filter(Boolean)
      .join(" ") || undefined;

  const borderClass = error
    ? "border-[var(--color-danger-border)]"
    : success
      ? "border-[var(--color-success)]"
      : "border-[var(--color-border-dark)]";

  return (
    <div className="space-y-1.5">
      {labelAddon ? (
        <div className="flex items-baseline justify-between gap-[var(--space-2)]">
          <label
            htmlFor={inputId}
            className="block text-[var(--text-sm)] font-medium text-[var(--color-text-primary)]"
          >
            {label}
          </label>
          {labelAddon}
        </div>
      ) : (
        <label
          htmlFor={inputId}
          className="block text-[var(--text-sm)] font-medium text-[var(--color-text-primary)]"
        >
          {label}
        </label>
      )}
      <input
        ref={ref}
        id={inputId}
        aria-invalid={Boolean(error)}
        aria-describedby={describedBy}
        className={`min-h-11 w-full rounded-[var(--radius-control)] border bg-[var(--color-background)] px-3.5 py-2.5 text-[var(--text-sm)] text-[var(--color-text-primary)] placeholder:text-[var(--color-disabled)] disabled:cursor-not-allowed disabled:opacity-50 ${borderClass} ${className}`}
        {...rest}
      />
      {hint ? (
        <p id={hintId} className="text-[var(--text-xs)] text-[var(--color-text-muted)]">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p
          id={errorId}
          role="alert"
          className="text-[var(--text-xs)] font-medium text-[var(--color-danger-border)]"
        >
          {error}
        </p>
      ) : null}
      {!error && success ? (
        <p
          id={successId}
          role="status"
          className="text-[var(--text-xs)] font-medium text-[var(--color-success)]"
        >
          {success}
        </p>
      ) : null}
    </div>
  );
}
