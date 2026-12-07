"use client";

import { useId } from "react";

export interface SwitchProps {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  id?: string;
}

export function Switch({
  label,
  description,
  checked,
  onChange,
  disabled = false,
  id,
}: SwitchProps) {
  const generatedId = useId();
  const switchId = id ?? generatedId;

  return (
    <div className="flex min-h-11 items-center justify-between gap-3 rounded-[var(--radius-control)] border border-[var(--color-border-dark)] bg-[var(--color-surface-control)] px-3.5 py-2.5">
      <label
        htmlFor={switchId}
        className={`min-w-0 flex-1 ${disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"}`}
      >
        <span className="block text-[var(--text-sm)] font-bold text-[var(--color-text-primary)]">
          {label}
        </span>
        {description ? (
          <span className="block text-[var(--text-xs)] text-[var(--color-text-muted)]">
            {description}
          </span>
        ) : null}
      </label>

      <button
        id={switchId}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-[var(--radius-pill)] border transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${
          checked
            ? "border-[var(--color-brand-cyan)] bg-[var(--color-brand-cyan)] shadow-[var(--shadow-cyan-glow)]"
            : "border-[var(--color-border-strong)] bg-[var(--color-surface-dark)]"
        }`}
      >
        <span
          aria-hidden="true"
          className={`inline-block h-5 w-5 rounded-[var(--radius-pill)] transition-transform ${
            checked
              ? "translate-x-6 bg-[var(--color-text-dark)]"
              : "translate-x-1 bg-[var(--color-text-primary)]"
          }`}
        />
      </button>
    </div>
  );
}
