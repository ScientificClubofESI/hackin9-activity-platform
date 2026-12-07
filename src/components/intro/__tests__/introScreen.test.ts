import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/image", () => ({
  default: ({
    src,
    alt,
    priority,
    onError,
    ...rest
  }: {
    src: string;
    alt: string;
    priority?: boolean;
    onError?: () => void;
    [key: string]: unknown;
  }) => {
    void priority;
    void onError;
    return React.createElement("img", { src, alt, ...rest });
  },
}));

import HeroLogo3D, {
  DEPTH_EDGES,
  H_PATHS,
  LOGO_3D_ASSET_SRC,
} from "../HeroLogo3D";
import { IntroScreen, IntroScreenView } from "../IntroScreen";
import {
  INTRO_STORAGE_KEY,
  introPhaseStore,
  resolveInitialClientPhase,
  type IntroRuntimeEnv,
} from "../introState";

function createMockEnv(opts?: {
  stored?: string | null;
  reducedMotion?: boolean;
  throwStorage?: boolean;
}): {
  env: IntroRuntimeEnv;
  storage: Map<string, string>;
} {
  const storage = new Map<string, string>();
  if (opts?.stored !== undefined && opts.stored !== null) {
    storage.set(INTRO_STORAGE_KEY, opts.stored);
  }

  const env: IntroRuntimeEnv = {
    getItem: (key) => {
      if (opts?.throwStorage) throw new Error("Storage blocked");
      return storage.get(key) ?? null;
    },
    setItem: (key, value) => {
      if (opts?.throwStorage) throw new Error("Storage blocked");
      storage.set(key, value);
    },
    prefersReducedMotion: () => opts?.reducedMotion ?? false,
  };

  return { env, storage };
}

describe("HackIn 9.0 IntroScreen & HeroLogo3D", () => {
  beforeEach(() => {
    introPhaseStore.resetForTests(null);
  });

  it("ships the 3D logo image asset referenced by HeroLogo3D", () => {
    const assetPath = path.resolve(
      process.cwd(),
      "public",
      LOGO_3D_ASSET_SRC.replace(/^\//, ""),
    );
    expect(fs.existsSync(assetPath)).toBe(true);
    expect(LOGO_3D_ASSET_SRC).toBe("/brand/logos/LOGO 3D.png");
  });

  it("renders main content accessible on server SSR for no-JS / hydration parity", () => {
    const html = renderToStaticMarkup(
      React.createElement(
        IntroScreen,
        null,
        React.createElement("main", null, "Sign in card"),
      ),
    );

    expect(html).toContain("data-intro-app");
    expect(html).toContain("Sign in card");
    expect(html).not.toContain("data-intro-overlay");
  });

  it("plays the intro on first visit in a session and locks underlying content", () => {
    const { env } = createMockEnv({ stored: null, reducedMotion: false });
    expect(resolveInitialClientPhase(env)).toBe("playing");

    const html = renderToStaticMarkup(
      React.createElement(
        IntroScreenView,
        { phase: "playing" },
        React.createElement("main", null, "Access Portal"),
      ),
    );

    expect(html).toContain('data-intro-overlay=""');
    expect(html).toContain('data-phase="playing"');
    expect(html).toContain("bg-[var(--color-background)]");
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain("opacity-0 pointer-events-none");
    expect(html).toContain(LOGO_3D_ASSET_SRC);
  });

  it("preserves downloaded H_PATHS, DEPTH_EDGES, depth planes, and floor shadow in HeroLogo3D", () => {
    const html = renderToStaticMarkup(React.createElement(HeroLogo3D));

    expect(H_PATHS).toHaveLength(4);
    expect(DEPTH_EDGES).toHaveLength(10);
    for (const p of H_PATHS) {
      expect(html).toContain(p.d);
    }
    expect(html.match(/<line /g)?.length).toBe(DEPTH_EDGES.length);
    expect(html.match(/<img /g)?.length).toBe(3);
  });

  it("transitions playing -> exiting -> done, marks sessionStorage, and unmounts HeroLogo3D", () => {
    const { env, storage } = createMockEnv({ stored: null });
    expect(introPhaseStore.getSnapshot(env)).toBe("playing");

    introPhaseStore.beginExit(env);
    expect(storage.get(INTRO_STORAGE_KEY)).toBe("1");
    expect(introPhaseStore.getSnapshot(env)).toBe("exiting");

    const exitingHtml = renderToStaticMarkup(
      React.createElement(
        IntroScreenView,
        { phase: "exiting" },
        React.createElement("main", null, "Access Portal"),
      ),
    );
    expect(exitingHtml).toContain('<div data-intro-app=""><main>Access Portal</main></div>');
    expect(exitingHtml).toContain('data-phase="exiting"');
    expect(exitingHtml).toContain("opacity-0 pointer-events-none");

    introPhaseStore.complete(env);
    expect(introPhaseStore.getSnapshot(env)).toBe("done");

    const doneHtml = renderToStaticMarkup(
      React.createElement(
        IntroScreenView,
        { phase: "done" },
        React.createElement("main", null, "Access Portal"),
      ),
    );
    expect(doneHtml).toContain("Access Portal");
    expect(doneHtml).not.toContain("data-intro-overlay");
    expect(doneHtml).not.toContain(LOGO_3D_ASSET_SRC);
  });

  it("never replays when sessionStorage already marks the intro as seen", () => {
    const { env } = createMockEnv({ stored: "1", reducedMotion: false });
    expect(resolveInitialClientPhase(env)).toBe("done");
    expect(introPhaseStore.getSnapshot(env)).toBe("done");
  });

  it("respects prefers-reduced-motion by bypassing the 3D animation cleanly", () => {
    const { env, storage } = createMockEnv({ stored: null, reducedMotion: true });
    expect(resolveInitialClientPhase(env)).toBe("done");
    expect(storage.get(INTRO_STORAGE_KEY)).toBe("1");
  });

  it("handles blocked sessionStorage errors gracefully without blocking website access", () => {
    const { env } = createMockEnv({ throwStorage: true });
    expect(resolveInitialClientPhase(env)).toBe("done");
    expect(() => introPhaseStore.beginExit(env)).not.toThrow();
    expect(() => introPhaseStore.complete(env)).not.toThrow();
    expect(introPhaseStore.getSnapshot(env)).toBe("done");
  });

  it("keeps downloaded 3D wireframe animation CSS cleanly scoped without landing-page styles", () => {
    const cssPath = path.resolve(
      process.cwd(),
      "src/components/intro/HeroLogo3D.module.css",
    );
    const css = fs.readFileSync(cssPath, "utf8");

    expect(css).toContain("@keyframes logo3dStrokeDraw");
    expect(css).toContain("@keyframes logo3dFrontReveal");
    expect(css).toContain("@keyframes logo3dDepthReveal");
    expect(css).toContain("@keyframes logo3dOrbit");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toContain(
      "animation: logo3dFrontReveal 4.1s cubic-bezier(0.22, 1, 0.36, 1) forwards;",
    );
    expect(css).not.toContain(".ellipse");
    expect(css).not.toContain(".heroFadeUp");
  });
});
