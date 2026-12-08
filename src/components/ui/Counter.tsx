"use client";

import { useId } from "react";
import { Minus, Plus } from "lucide-react";

export interface CounterProps {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  hint?: string;
  error?: string;
  disabled?: boolean;
  hideLabel?: boolean;
  id?: string;
}

export function Counter({
  label,
  value,
  onChange,
  min = 0,
  max,
  step = 1,
  hint,
  error,
  disabled = false,
  hideLabel = false,
  id,
}: CounterProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;

  function clamp(next: number): number {
    const floored = Math.max(min, Math.round(next));
    return max !== undefined ? Math.min(max, floored) : floored;
  }

  const canDecrement = !disabled && value > min;
  const canIncrement = !disabled && (max === undefined || value < max);

  return (
    <div className="space-y-1.5">
      <label
        htmlFor={inputId}
        className={
          hideLabel
            ? "sr-only"
            : "block text-[var(--text-sm)] font-medium text-[var(--color-text-primary)]"
        }
      >
        {label}
      </label>

      <div
        className={`flex min-h-11 items-center rounded-[var(--radius-control)] border bg-[var(--color-background)] p-1 ${
          error
            ? "border-[var(--color-danger-border)]"
            : "border-[var(--color-border-dark)]"
        }`}
      >
        <button
          type="button"
          aria-label={`Decrease ${label}`}
          disabled={!canDecrement}
          onClick={() => onChange(clamp(value - step))}
          className="inline-flex h-10 w-11 shrink-0 items-center justify-center rounded-[var(--radius-sm)] bg-[var(--color-surface-dark)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)] cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Minus className="h-4 w-4" aria-hidden="true" />
        </button>

        <input
          id={inputId}
          type="number"
          min={min}
          max={max}
          step={step}
          disabled={disabled}
          value={value}
          onChange={(e) => {
            const parsed = Number(e.target.value);
            onChange(Number.isNaN(parsed) ? min : clamp(parsed));
          }}
          className="min-w-0 flex-1 bg-transparent text-center text-[var(--text-base)] font-semibold tabular-nums text-[var(--color-text-primary)] focus:outline-none disabled:opacity-50"
        />

        <button
          type="button"
          aria-label={`Increase ${label}`}
          disabled={!canIncrement}
          onClick={() => onChange(clamp(value + step))}
          className="inline-flex h-10 w-11 shrink-0 items-center justify-center rounded-[var(--radius-sm)] bg-[var(--color-surface-dark)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)] cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {hint ? (
        <p className="text-[var(--text-xs)] text-[var(--color-text-muted)]">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p
          role="alert"
          className="text-[var(--text-xs)] font-medium text-[var(--color-danger-border)]"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}
