"use client";

import type { TransitionEvent } from "react";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import HeroLogo3D from "./HeroLogo3D";
import {
  INTRO_ANIMATION_FALLBACK_MS,
  INTRO_EXIT_DURATION_MS,
  INTRO_EXIT_FALLBACK_MS,
  introPhaseStore,
  type IntroPhase,
} from "./introState";

export interface IntroScreenProps {
  children: React.ReactNode;
}

export interface IntroScreenViewProps {
  phase: IntroPhase;
  children?: React.ReactNode;
  onRevealComplete?: () => void;
  onAssetError?: () => void;
  onOverlayTransitionEnd?: (event: TransitionEvent<HTMLDivElement>) => void;
}

export function IntroScreenView({
  phase,
  children,
  onRevealComplete,
  onAssetError,
  onOverlayTransitionEnd,
}: IntroScreenViewProps) {
  const isOverlayMounted = phase === "playing" || phase === "exiting";
  const isContentLocked = phase === "playing";

  return (
    <>
      <div
        data-intro-app=""
        aria-hidden={isContentLocked ? true : undefined}
        inert={isContentLocked ? true : undefined}
        className={isContentLocked ? "opacity-0 pointer-events-none" : undefined}
      >
        {children}
      </div>

      {isOverlayMounted && (
        <div
          role="region"
          aria-label="HackIn 9.0 opening animation"
          data-intro-overlay=""
          data-phase={phase}
          onTransitionEnd={onOverlayTransitionEnd}
          style={{ transitionDuration: `${INTRO_EXIT_DURATION_MS}ms` }}
          className={`fixed inset-0 z-[100] flex items-center justify-center bg-[var(--color-background)] [background-image:var(--gradient-canvas)] p-[var(--space-4)] transition-opacity ease-out ${
            phase === "exiting"
              ? "opacity-0 pointer-events-none"
              : "opacity-100"
          }`}
        >
          <HeroLogo3D
            onRevealComplete={onRevealComplete}
            onAssetError={onAssetError}
          />
        </div>
      )}
    </>
  );
}

export function IntroScreen({ children }: IntroScreenProps) {
  const router = useRouter();
  const phase = useSyncExternalStore(
    introPhaseStore.subscribe,
    () => introPhaseStore.getSnapshot(),
    introPhaseStore.getServerSnapshot,
  );

  const ensureIntendedDestination = useCallback(() => {
    if (typeof window === "undefined") return;
    const intended = introPhaseStore.getIntendedDestination();
    const current = `${window.location.pathname || "/"}${window.location.search || ""}${window.location.hash || ""}`;
    if (intended && intended !== current) {
      router.replace(intended);
    }
  }, [router]);

  const handleRevealComplete = useCallback(() => {
    ensureIntendedDestination();
    introPhaseStore.beginExit();
  }, [ensureIntendedDestination]);

  const handleAssetError = useCallback(() => {
    ensureIntendedDestination();
    introPhaseStore.complete();
  }, [ensureIntendedDestination]);

  function handleOverlayTransitionEnd(event: TransitionEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget) return;
    if (event.propertyName === "opacity" && phase === "exiting") {
      introPhaseStore.complete();
    }
  }

  // Side-effect synchronization: lock scroll while intro plays, clear the pre-paint
  // HTML attribute once React takes over, and install defensive fallback timers.
  useEffect(() => {
    if (typeof document === "undefined") return;

    delete document.documentElement.dataset.introPending;

    if (phase === "playing") {
      const previousOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";

      const animationTimeout = window.setTimeout(() => {
        ensureIntendedDestination();
        introPhaseStore.beginExit();
      }, INTRO_ANIMATION_FALLBACK_MS);

      return () => {
        window.clearTimeout(animationTimeout);
        document.body.style.overflow = previousOverflow;
      };
    }

    if (phase === "exiting") {
      const exitTimeout = window.setTimeout(() => {
        introPhaseStore.complete();
      }, INTRO_EXIT_FALLBACK_MS);

      return () => {
        window.clearTimeout(exitTimeout);
      };
    }
  }, [phase, ensureIntendedDestination]);

  return (
    <IntroScreenView
      phase={phase}
      onRevealComplete={handleRevealComplete}
      onAssetError={handleAssetError}
      onOverlayTransitionEnd={handleOverlayTransitionEnd}
    >
      {children}
    </IntroScreenView>
  );
}
