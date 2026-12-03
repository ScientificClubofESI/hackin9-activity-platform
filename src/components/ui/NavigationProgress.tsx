"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";

const NAV_START_EVENT = "hackpoints:navigation-start";

/**
 * Programmatic hook for imperative navigations (e.g. login redirect) so the
 * top navigation progress bar starts immediately before route commit.
 */
export function startNavigationProgress(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(NAV_START_EVENT));
  }
}

export interface TopProgressBarProps {
  visible: boolean;
  progress: number;
  fixed?: boolean;
  label?: string;
}

/**
 * Pure visual progress bar primitive using only theme tokens (solid cyan,
 * 3px height, no gradient, reduced-motion safe).
 */
export function TopProgressBar({
  visible,
  progress,
  fixed = true,
  label = "Page loading",
}: TopProgressBarProps) {
  if (!visible && progress <= 0) {
    return null;
  }

  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(progress)}
      className={`${
        fixed ? "fixed top-0 left-0 right-0 z-50" : "relative w-full"
      } h-[3px] overflow-hidden bg-transparent pointer-events-none transition-opacity duration-150 motion-reduce:transition-none ${
        visible ? "opacity-100" : "opacity-0"
      }`}
    >
      <div
        className="h-full bg-[var(--color-brand-cyan)] transition-[width] duration-200 ease-out motion-reduce:transition-none"
        style={{ width: `${Math.max(0, Math.min(100, progress))}%` }}
      />
    </div>
  );
}

/**
 * App-wide client navigation progress indicator mounted in RootLayout.
 * Starts on internal link clicks or programmatic `startNavigationProgress()`,
 * and completes when the route pathname or search params commit.
 */
export function NavigationProgress() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [visible, setVisible] = useState(false);
  const [progress, setProgress] = useState(0);

  const trickleTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const safetyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimers = useCallback(() => {
    if (trickleTimerRef.current) {
      clearInterval(trickleTimerRef.current);
      trickleTimerRef.current = null;
    }
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    if (safetyTimerRef.current) {
      clearTimeout(safetyTimerRef.current);
      safetyTimerRef.current = null;
    }
  }, []);

  const begin = useCallback(() => {
    clearTimers();
    setVisible(true);
    setProgress(22);

    trickleTimerRef.current = setInterval(() => {
      setProgress((prev) => {
        if (prev >= 88) return prev;
        const step = prev < 55 ? 10 : prev < 75 ? 5 : 2;
        return Math.min(88, prev + step);
      });
    }, 180);

    safetyTimerRef.current = setTimeout(() => {
      clearTimers();
      setProgress(100);
      hideTimerRef.current = setTimeout(() => {
        setVisible(false);
        setProgress(0);
      }, 150);
    }, 12_000);
  }, [clearTimers]);

  const finish = useCallback(() => {
    clearTimers();
    setProgress((prev) => (prev > 0 ? 100 : 0));
    hideTimerRef.current = setTimeout(() => {
      setVisible(false);
      setProgress(0);
    }, 160);
  }, [clearTimers]);

  const routeKey = `${pathname}?${searchParams.toString()}`;
  const lastRouteRef = useRef(routeKey);

  useEffect(() => {
    if (lastRouteRef.current !== routeKey) {
      lastRouteRef.current = routeKey;
      const timer = setTimeout(() => {
        finish();
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [finish, routeKey]);

  useEffect(() => {
    function handleNavEvent() {
      begin();
    }

    function handleLinkClick(event: globalThis.MouseEvent) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }

      const target = event.target as HTMLElement | null;
      const anchor = target?.closest("a[href]") as HTMLAnchorElement | null;
      if (!anchor) return;
      if (anchor.target === "_blank" || anchor.hasAttribute("download")) return;

      const rawHref = anchor.getAttribute("href");
      if (!rawHref || rawHref.startsWith("#")) return;

      try {
        const dest = new URL(anchor.href, window.location.href);
        if (dest.origin !== window.location.origin) return;
        if (
          dest.pathname === window.location.pathname &&
          dest.search === window.location.search
        ) {
          return;
        }
        begin();
      } catch {
        // Ignore malformed URLs
      }
    }

    window.addEventListener(NAV_START_EVENT, handleNavEvent);
    document.addEventListener("click", handleLinkClick);
    return () => {
      window.removeEventListener(NAV_START_EVENT, handleNavEvent);
      document.removeEventListener("click", handleLinkClick);
      clearTimers();
    };
  }, [begin, clearTimers]);

  return <TopProgressBar visible={visible} progress={progress} fixed />;
}
