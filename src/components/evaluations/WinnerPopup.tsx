"use client";

import { useEffect } from "react";

export const WINNER_POPUP_DURATION_MS = 4000;
export const WINNER_POPUP_EXIT_MS = 220;

export interface WinnerPopupProps {
  /** Team name only — never pass team number, slot position, or start time. */
  teamName: string;
  closing?: boolean;
  reducedMotion?: boolean;
  /** Render inside a static preview container (/dev/design) instead of fixed viewport overlay. */
  inlinePreview?: boolean;
  onDismiss?: () => void;
}

/**
 * Stage reveal popup displaying ONLY the drawn team's name in large display type.
 * Dismissible early by pointer click, Space, Enter, or Escape.
 */
export function WinnerPopup({
  teamName,
  closing = false,
  reducedMotion = false,
  inlinePreview = false,
  onDismiss,
}: WinnerPopupProps) {
  useEffect(() => {
    if (inlinePreview || !onDismiss || typeof window === "undefined") return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === " " || e.key === "Enter" || e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onDismiss();
      }
    };

    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => {
      window.removeEventListener("keydown", handleKeyDown, { capture: true });
    };
  }, [inlinePreview, onDismiss]);

  const hasArabicScript = /\p{Script=Arabic}/u.test(teamName);
  const chars = Array.from(teamName);

  const innerContent = (
    <div className="relative flex items-center justify-center p-[var(--space-4)]">
      {!reducedMotion ? (
        <div
          aria-hidden="true"
          className="wheel-popup-burst pointer-events-none absolute inset-[-64px] rounded-full"
        />
      ) : null}

      <div
        className={`wheel-popup-card relative max-w-3xl rounded-[var(--radius-lg)] border border-[var(--color-brand-cyan)] bg-[var(--color-surface-dark)] px-[var(--space-7)] py-[var(--space-6)] text-center ${
          closing ? "wheel-popup-card--closing" : ""
        }`}
      >
        <p
          dir="auto"
          className="text-[var(--text-big-screen)] font-bold leading-[var(--leading-tight)] tracking-[var(--tracking-tight)] text-[var(--color-text-primary)]"
        >
          {reducedMotion ? (
            teamName
          ) : hasArabicScript ? (
            <span className="wheel-letter-in">{teamName}</span>
          ) : (
            <>
              <span className="sr-only">{teamName}</span>
              <span aria-hidden="true">
                {chars.map((ch, idx) => (
                  <span
                    key={`${idx}-${ch}`}
                    className="wheel-letter-in"
                    style={{ animationDelay: `${idx * 28}ms` }}
                  >
                    {ch === " " ? "\u00A0" : ch}
                  </span>
                ))}
              </span>
            </>
          )}
        </p>
      </div>
    </div>
  );

  if (inlinePreview) {
    return (
      <div
        role="dialog"
        aria-label={teamName}
        className="wheel-popup-backdrop relative flex min-h-[240px] w-full items-center justify-center overflow-hidden rounded-[var(--radius-lg)] border border-[var(--color-border-dark)] p-[var(--space-5)]"
      >
        {innerContent}
      </div>
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-live="assertive"
      aria-label={teamName}
      onClick={() => onDismiss?.()}
      className={`wheel-popup-backdrop fixed inset-0 z-40 flex cursor-pointer items-center justify-center p-[var(--space-4)] ${
        closing ? "wheel-popup-backdrop--closing" : ""
      }`}
    >
      {innerContent}
    </div>
  );
}
