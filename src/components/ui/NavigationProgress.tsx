"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import {
  getActiveLoadingTasks,
  subscribeLoadingTasks,
} from "@/lib/api/client";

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
        className="h-full bg-[var(--color-brand-cyan)] [background-image:var(--gradient-cta)] shadow-[var(--shadow-brand-glow)] transition-[width] duration-200 ease-out motion-reduce:transition-none"
        style={{ width: `${Math.max(0, Math.min(100, progress))}%` }}
      />
    </div>
  );
}

/**
 * App-wide client loading indicator mounted in RootLayout.
 * Driven both by route navigations and in-flight user `apiFetch` requests
 * via a ref-counted activity tracker (single loading indicator app-wide).
 */
export function NavigationProgress() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [visible, setVisible] = useState(false);
  const [progress, setProgress] = useState(0);

  const navPendingRef = useRef(false);
  const apiCountRef = useRef(0);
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
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    setVisible(true);
    setProgress((prev) => (prev > 12 && prev < 92 ? prev : 24));

    if (!trickleTimerRef.current) {
      trickleTimerRef.current = setInterval(() => {
        setProgress((prev) => {
          if (prev >= 88) return prev;
          const step = prev < 55 ? 10 : prev < 75 ? 5 : 2;
          return Math.min(88, prev + step);
        });
      }, 180);
    }

    if (safetyTimerRef.current) {
      clearTimeout(safetyTimerRef.current);
    }
    safetyTimerRef.current = setTimeout(() => {
      navPendingRef.current = false;
      clearTimers();
      setProgress(100);
      hideTimerRef.current = setTimeout(() => {
        setVisible(false);
        setProgress(0);
      }, 150);
    }, 12_000);
  }, [clearTimers]);

  const maybeFinish = useCallback(() => {
    if (navPendingRef.current || apiCountRef.current > 0) {
      return;
    }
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
      navPendingRef.current = false;
      const timer = setTimeout(() => {
        maybeFinish();
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [maybeFinish, routeKey]);

  useEffect(() => {
    apiCountRef.current = getActiveLoadingTasks();
    if (apiCountRef.current > 0) {
      begin();
    }

    const unsubscribeTasks = subscribeLoadingTasks((count) => {
      apiCountRef.current = count;
      if (count > 0) {
        begin();
      } else {
        maybeFinish();
      }
    });

    function handleNavEvent() {
      navPendingRef.current = true;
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
        navPendingRef.current = true;
        begin();
      } catch {
        // Ignore malformed URLs
      }
    }

    window.addEventListener(NAV_START_EVENT, handleNavEvent);
    document.addEventListener("click", handleLinkClick);
    return () => {
      unsubscribeTasks();
      window.removeEventListener(NAV_START_EVENT, handleNavEvent);
      document.removeEventListener("click", handleLinkClick);
      clearTimers();
    };
  }, [begin, clearTimers, maybeFinish]);

  return <TopProgressBar visible={visible} progress={progress} fixed />;
}
