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
  getPathname: () => string;
  getDestination: () => string;
  isReloadNavigation: () => boolean;
}

/**
 * In HackPoints, "/" (AccessPage) is the login/access entry route.
 * "/access" is also accepted for path robustness.
 */
export function isAccessRoute(pathname: string): boolean {
  const normalized = pathname.trim() || "/";
  return normalized === "/" || normalized === "/access";
}

function detectBrowserReloadNavigation(): boolean {
  try {
    if (typeof window === "undefined") return false;
    if (
      typeof performance !== "undefined" &&
      typeof performance.getEntriesByType === "function"
    ) {
      const entries = performance.getEntriesByType("navigation");
      const first = entries?.[0] as PerformanceNavigationTiming | undefined;
      if (first && typeof first.type === "string") {
        return first.type === "reload";
      }
    }
    const legacyNav = (
      performance as Performance & { navigation?: { type?: number } }
    )?.navigation;
    return legacyNav?.type === 1;
  } catch {
    return false;
  }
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
    getPathname: () => {
      try {
        return window.location.pathname || "/";
      } catch {
        return "/";
      }
    },
    getDestination: () => {
      try {
        return `${window.location.pathname || "/"}${window.location.search || ""}${window.location.hash || ""}`;
      } catch {
        return "/";
      }
    },
    isReloadNavigation: detectBrowserReloadNavigation,
  };
}

/**
 * Resolves the initial client phase when a document loads:
 * - Reduced motion preference -> marks seen and returns "done" immediately
 * - First visit in session -> "playing"
 * - Reload while on the Access page ("/" or "/access") -> "playing"
 * - Navigating normally to Access or reloading other pages in same session -> "done"
 * - Storage error -> fails safely to "done" (never blocks website access)
 */
export function resolveInitialClientPhase(
  env: IntroRuntimeEnv | null = getBrowserEnv(),
): Exclude<IntroPhase, "server"> {
  if (!env) return "done";

  try {
    if (env.prefersReducedMotion()) {
      env.setItem(INTRO_STORAGE_KEY, "1");
      return "done";
    }

    const alreadySeen = env.getItem(INTRO_STORAGE_KEY) === "1";
    const replayOnAccessReload =
      isAccessRoute(env.getPathname()) && env.isReloadNavigation();

    if (alreadySeen && !replayOnAccessReload) {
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
  private intendedDestination: string | null = null;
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
      if (this.phase === "playing" && env) {
        this.intendedDestination = env.getDestination();
      }
    }
    return this.phase;
  };

  getIntendedDestination(): string | null {
    return this.intendedDestination;
  }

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
    this.intendedDestination = null;
    this.emit();
  }

  private emit() {
    for (const listener of this.listeners) {
      listener();
    }
  }
}

export const introPhaseStore = new IntroPhaseStore();
