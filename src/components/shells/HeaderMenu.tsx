"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { Menu, X } from "lucide-react";
import { Button } from "@/components/ui";

export interface HeaderMenuProps {
  /** Accessible label for the mobile menu toggle button. */
  ariaLabel?: string;
  /** Optional visible compact text beside the menu icon (e.g. active organizer name). */
  triggerLabel?: string;
  /** Highlights the trigger border using the warning token (e.g. unset organizer). */
  triggerWarning?: boolean;
  /** Optional initial open state for design showcase and tests. */
  initialOpen?: boolean;
  children: ReactNode;
}

/**
 * Compact mobile header menu built from theme tokens and Button.
 * Supports keyboard toggle, Escape close (deferring to an open child Select listbox),
 * and outside pointer click dismissal.
 */
export function HeaderMenu({
  ariaLabel = "Open navigation menu",
  triggerLabel,
  triggerWarning = false,
  initialOpen = false,
  children,
}: HeaderMenuProps) {
  const [open, setOpen] = useState(initialOpen);
  const panelId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;

    function handlePointerDown(event: Event) {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    }

    function handleDocumentKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (containerRef.current?.querySelector('[role="listbox"]')) {
        return;
      }
      setOpen(false);
      triggerRef.current?.focus();
    }

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleDocumentKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleDocumentKeyDown);
    };
  }, [open]);

  function handleContainerKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (e.key !== "Escape" || !open) return;
    if (containerRef.current?.querySelector('[role="listbox"]')) {
      return;
    }
    e.stopPropagation();
    setOpen(false);
    triggerRef.current?.focus();
  }

  return (
    <div
      ref={containerRef}
      className="relative"
      onKeyDown={handleContainerKeyDown}
    >
      <Button
        ref={triggerRef}
        type="button"
        variant="secondary"
        size="md"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-haspopup="true"
        aria-controls={panelId}
        onClick={() => setOpen((prev) => !prev)}
        className={`px-[var(--space-3)] ${
          triggerWarning
            ? "border-[var(--color-warning)] text-[var(--color-warning)]"
            : ""
        }`}
      >
        {open ? (
          <X className="h-4 w-4 shrink-0" aria-hidden="true" />
        ) : (
          <Menu className="h-4 w-4 shrink-0" aria-hidden="true" />
        )}
        {triggerLabel ? (
          <span className="max-w-[68px] truncate text-[var(--text-xs)]">
            {triggerLabel}
          </span>
        ) : (
          <span className="sr-only">{ariaLabel}</span>
        )}
      </Button>

      {open ? (
        <div
          id={panelId}
          role="region"
          aria-label={ariaLabel}
          className="absolute right-0 top-full z-50 mt-[var(--space-2)] w-72 max-w-[calc(100vw-var(--space-6))] rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-[var(--color-surface-elevated)] p-[var(--space-4)] shadow-[var(--shadow-elevated)] backdrop-blur-xl"
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}
