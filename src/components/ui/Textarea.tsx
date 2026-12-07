import type { TextareaHTMLAttributes } from "react";
import { useId } from "react";

export interface TextareaProps
  extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label: string;
  hint?: string;
  error?: string;
}

export function Textarea({
  label,
  hint,
  error,
  id,
  className = "",
  dir = "auto",
  ...rest
}: TextareaProps) {
  const generatedId = useId();
  const textareaId = id ?? generatedId;
  const errorId = `${textareaId}-error`;
  const hintId = `${textareaId}-hint`;

  const describedBy =
    [error ? errorId : null, hint ? hintId : null].filter(Boolean).join(" ") ||
    undefined;

  return (
    <div className="space-y-1.5">
      <label
        htmlFor={textareaId}
        className="block text-[var(--text-sm)] font-bold text-[var(--color-text-primary)]"
      >
        {label}
      </label>
      <textarea
        id={textareaId}
        dir={dir}
        aria-invalid={Boolean(error)}
        aria-describedby={describedBy}
        className={`w-full rounded-[var(--radius-control)] border bg-[var(--color-surface-control)] px-3.5 py-2.5 text-[var(--text-sm)] text-[var(--color-text-primary)] placeholder:text-[var(--color-disabled)] disabled:cursor-not-allowed disabled:opacity-50 scrollbar-thin ${
          error
            ? "border-[var(--color-danger-border)]"
            : "border-[var(--color-border-dark)]"
        } ${className}`}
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
          className="text-[var(--text-xs)] font-bold text-[var(--color-danger-border)]"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}
