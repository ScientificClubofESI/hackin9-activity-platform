export const INTRO_STORAGE_KEY = "hackpoints_intro_seen";

/** Matches the single-shot HeroLogo3D keyframe duration plus buffer as a fail-safe ceiling. */
export const INTRO_ANIMATION_FALLBACK_MS = 6000;

/** Matches the overlay opacity exit transition duration plus buffer. */
export const INTRO_EXIT_DURATION_MS = 400;
export const INTRO_EXIT_FALLBACK_MS = 600;

export type IntroPhase = "server" | "playing" | "exiting" | "done";

export interface IntroRuntimeEnv {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  prefersReducedMotion: () => boolean;
}

function getBrowserEnv(): IntroRuntimeEnv | null {
  if (typeof window === "undefined") return null;
  return {
    getItem: (key) => {
      try {
        return window.sessionStorage.getItem(key);
      } catch {
        return null;
      }
    },
    setItem: (key, value) => {
      try {
        window.sessionStorage.setItem(key, value);
      } catch {
        // Ignore storage write restrictions in private/locked browsers
      }
    },
    prefersReducedMotion: () => {
      try {
        return (
          typeof window.matchMedia === "function" &&
          window.matchMedia("(prefers-reduced-motion: reduce)").matches
        );
      } catch {
        return false;
      }
    },
  };
}

/**
 * Resolves the initial client phase before rendering the intro:
 * - Already seen in this browser session -> "done" (never replays on nav/reload)
 * - Reduced motion preference -> marks seen and returns "done" immediately
 * - First visit with normal motion -> "playing"
 * - Storage error -> fails safely ("playing" or "done" depending on session read; never blocks access)
 */
export function resolveInitialClientPhase(
  env: IntroRuntimeEnv | null = getBrowserEnv(),
): Exclude<IntroPhase, "server"> {
  if (!env) return "done";

  try {
    if (env.getItem(INTRO_STORAGE_KEY) === "1") {
      return "done";
    }
    if (env.prefersReducedMotion()) {
      env.setItem(INTRO_STORAGE_KEY, "1");
      return "done";
    }
    return "playing";
  } catch {
    return "done";
  }
}

export function markIntroSeen(
  env: Pick<IntroRuntimeEnv, "setItem"> | null = getBrowserEnv(),
): void {
  if (!env) return;
  try {
    env.setItem(INTRO_STORAGE_KEY, "1");
  } catch {
    // Best-effort persistence only
  }
}

class IntroPhaseStore {
  private phase: Exclude<IntroPhase, "server"> | null = null;
  private listeners = new Set<() => void>();

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getServerSnapshot = (): IntroPhase => "server";

  getSnapshot = (
    env: IntroRuntimeEnv | null = getBrowserEnv(),
  ): IntroPhase => {
    if (this.phase === null) {
      this.phase = resolveInitialClientPhase(env);
    }
    return this.phase;
  };

  beginExit = (
    env: Pick<IntroRuntimeEnv, "setItem"> | null = getBrowserEnv(),
  ): void => {
    if (this.phase !== "playing") return;
    markIntroSeen(env);
    this.phase = "exiting";
    this.emit();
  };

  complete = (
    env: Pick<IntroRuntimeEnv, "setItem"> | null = getBrowserEnv(),
  ): void => {
    if (this.phase === "done") return;
    markIntroSeen(env);
    this.phase = "done";
    this.emit();
  };

  /** Test helper to reset store between unit test cases. */
  resetForTests(initialPhase: Exclude<IntroPhase, "server"> | null = null): void {
    this.phase = initialPhase;
    this.emit();
  }

  private emit() {
    for (const listener of this.listeners) {
      listener();
    }
  }
}

export const introPhaseStore = new IntroPhaseStore();
