import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getCachedOrganizers,
  invalidateOrganizersCache,
} from "@/lib/activities/organizersCache";

vi.mock("server-only", () => ({}));

// Simulated shared Postgres organizers store across users/reloads (never touches real DB)
interface FakeDbState {
  nextId: number;
  rows: Array<{ id: number; name: string }>;
  failWrites: boolean;
  locks: Map<string, Promise<void>>;
  broadcasts: Array<{ event: string; payload: Record<string, unknown> }>;
}

function createFakeDb(initialNames: string[] = ["Amine", "Sarah"]): FakeDbState {
  return {
    nextId: initialNames.length + 1,
    rows: initialNames.map((name, idx) => ({ id: idx + 1, name })),
    failWrites: false,
    locks: new Map(),
    broadcasts: [],
  };
}

let dbState: FakeDbState = createFakeDb();
let mockTechAuthorized = true;

vi.mock("@/lib/auth/session", () => ({
  requireTechSession: vi.fn(async () => {
    if (!mockTechAuthorized) {
      return {
        ok: false,
        response: new Response(JSON.stringify({ error: "Unauthorized" }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        }),
      };
    }
    return {
      ok: true,
      session: { role: "tech" as const, teamNumber: null },
    };
  }),
}));

vi.mock("@/lib/supabase/realtime", () => ({
  broadcastRealtimeEvent: vi.fn(
    async (event: string, payload: Record<string, unknown>) => {
      dbState.broadcasts.push({ event, payload });
    },
  ),
}));

vi.mock("@/lib/db/pg", () => {
  async function runQuery<R>(
    sql: string,
    params: unknown[] = [],
  ): Promise<{ rows: R[]; rowCount: number }> {
    const clean = sql.replace(/\s+/g, " ").trim();

    if (clean.includes("pg_advisory_xact_lock")) {
      return { rows: [] as R[], rowCount: 0 };
    }

    if (clean.startsWith("SELECT name FROM organizers ORDER BY name ASC")) {
      const sorted = [...dbState.rows]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((r) => ({ name: r.name }));
      return { rows: sorted as R[], rowCount: sorted.length };
    }

    if (clean.startsWith("SELECT name FROM organizers ORDER BY id ASC")) {
      const ordered = [...dbState.rows]
        .sort((a, b) => a.id - b.id)
        .map((r) => ({ name: r.name }));
      return { rows: ordered as R[], rowCount: ordered.length };
    }

    if (clean.startsWith("INSERT INTO organizers (name)")) {
      if (dbState.failWrites) {
        throw new Error("Simulated database write failure");
      }
      const name = String(params[0] ?? "");
      if (dbState.rows.some((r) => r.name === name)) {
        return { rows: [] as R[], rowCount: 0 };
      }
      dbState.rows.push({ id: dbState.nextId++, name });
      return { rows: [{ name }] as R[], rowCount: 1 };
    }

    throw new Error(`Unexpected mocked SQL: ${clean}`);
  }

  return {
    withPgQuery: async <T>(
      fn: (db: { query: typeof runQuery }) => Promise<T>,
    ) => fn({ query: runQuery }),
    withPgTransaction: async <T>(
      fn: (tx: { query: typeof runQuery }) => Promise<T>,
    ) => {
      // Serialize concurrent transactions taking the same advisory lock key
      let releaseLock: (() => void) | undefined;
      const queuedLockKeys: string[] = [];

      const txClient = {
        query: async <R>(sql: string, params: unknown[] = []) => {
          if (sql.includes("pg_advisory_xact_lock")) {
            const key = String(params[0] ?? "");
            queuedLockKeys.push(key);
            while (dbState.locks.has(key)) {
              await dbState.locks.get(key);
            }
            let resolver!: () => void;
            const promise = new Promise<void>((res) => {
              resolver = res;
            });
            releaseLock = () => {
              dbState.locks.delete(key);
              resolver();
            };
            dbState.locks.set(key, promise);
            // Yield microtask to let concurrent callers race fairly up to the lock
            await Promise.resolve();
            return { rows: [] as R[], rowCount: 0 };
          }
          return runQuery<R>(sql, params);
        },
      };

      try {
        return await fn(txClient);
      } finally {
        releaseLock?.();
      }
    },
  };
});

import { GET as getOrganizersRoute, POST as postOrganizersRoute } from "@/app/api/tech/organizers/route";
import {
  addSharedOrganizer,
  listSharedOrganizers,
} from "@/lib/activities/organizersService";

describe("Shared organizers server persistence & concurrency", () => {
  beforeEach(() => {
    dbState = createFakeDb(["Amine", "Sarah"]);
    mockTechAuthorized = true;
    invalidateOrganizersCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    invalidateOrganizersCache();
  });

  it("1 & 2. saves a new organizer through POST /api/tech/organizers, refreshes cache, and broadcasts update", async () => {
    const req = new Request("http://localhost/api/tech/organizers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "  Ahmed  " }),
    });

    const res = await postOrganizersRoute(req);
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      organizer: string;
      created: boolean;
      organizers: string[];
    };

    expect(body).toEqual({
      organizer: "Ahmed",
      created: true,
      organizers: ["Ahmed", "Amine", "Sarah"],
    });
    expect(dbState.rows.map((r) => r.name)).toContain("Ahmed");
    expect(dbState.broadcasts).toEqual([
      { event: "organizers_updated", payload: { organizer: "Ahmed" } },
    ]);
  });

  it("3 & 4. makes saved organizer available to another user and after reload/cache clear", async () => {
    await addSharedOrganizer("Ahmed");

    // Simulate reload / separate server worker reading organizers fresh
    invalidateOrganizersCache();
    const afterReload = await getCachedOrganizers();
    expect(afterReload).toEqual(["Ahmed", "Amine", "Sarah"]);

    // Another tech user calling GET /api/tech/organizers sees the same list
    const getRes = await getOrganizersRoute();
    expect(getRes.status).toBe(200);
    const getBody = (await getRes.json()) as { organizers: string[] };
    expect(getBody.organizers).toEqual(["Ahmed", "Amine", "Sarah"]);
  });

  it("5. prevents duplicates differing only by capitalization or extra whitespace and preserves existing row", async () => {
    await addSharedOrganizer("Ahmed");
    const countBefore = dbState.rows.length;

    for (const variant of ["ahmed", "AHMED", "  aHmEd  ", "Ahmed"]) {
      const res = await postOrganizersRoute(
        new Request("http://localhost/api/tech/organizers", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: variant }),
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        organizer: string;
        created: boolean;
        organizers: string[];
      };
      expect(body.created).toBe(false);
      expect(body.organizer).toBe("Ahmed");
      expect(body.organizers).toEqual(["Ahmed", "Amine", "Sarah"]);
    }

    expect(dbState.rows).toHaveLength(countBefore);
  });

  it("6. rejects empty, whitespace-only, too-short, and invalid names cleanly with HTTP 400", async () => {
    for (const invalid of ["", "   ", "A", "A".repeat(41), "Ahmed@ESI!"]) {
      const res = await postOrganizersRoute(
        new Request("http://localhost/api/tech/organizers", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: invalid }),
        }),
      );
      expect(res.status).toBe(400);
    }

    expect(dbState.rows.map((r) => r.name)).toEqual(["Amine", "Sarah"]);
  });

  it("7. returns HTTP 500 cleanly on database error without corrupting existing organizer list", async () => {
    dbState.failWrites = true;

    const res = await postOrganizersRoute(
      new Request("http://localhost/api/tech/organizers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Yasmine" }),
      }),
    );

    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("Could not save organizer");
    expect(dbState.rows.map((r) => r.name)).toEqual(["Amine", "Sarah"]);

    // Subsequent read still works cleanly
    dbState.failWrites = false;
    await expect(listSharedOrganizers()).resolves.toEqual(["Amine", "Sarah"]);
  });

  it("8. handles concurrent additions for the same or different-cased name without duplicate rows", async () => {
    const [r1, r2, r3] = await Promise.all([
      addSharedOrganizer("  ahmed  "),
      addSharedOrganizer("Ahmed"),
      addSharedOrganizer("AHMED"),
    ]);

    const ahmedRows = dbState.rows.filter(
      (r) => r.name.toLowerCase() === "ahmed",
    );
    expect(ahmedRows).toHaveLength(1);
    expect([r1.created, r2.created, r3.created].filter(Boolean)).toHaveLength(1);
    expect(r1.organizer).toBe(r2.organizer);
    expect(r2.organizer).toBe(r3.organizer);
    expect(r3.organizers).toEqual([r1.organizer, "Amine", "Sarah"]);
  });
});

import type { OrganizerContextValue } from "@/components/tech/OrganizerContext";

describe("OrganizerProvider client auto-save & Select state updates", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it("auto-saves new 'Other' name, updates Select list immediately, deduplicates concurrent submits, and handles API errors", async () => {
    const states: unknown[] = [];
    const refs: Array<{ current: unknown }> = [];
    const cookieJar: string[] = [];
    const localMap = new Map<string, string>();
    const refreshed = vi.fn();

    vi.stubGlobal("window", {
      localStorage: {
        getItem: (k: string) => localMap.get(k) ?? null,
        setItem: (k: string, v: string) => {
          localMap.set(k, v);
        },
        removeItem: (k: string) => {
          localMap.delete(k);
        },
      },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    vi.stubGlobal("document", {
      set cookie(v: string) {
        cookieJar.push(v);
      },
      get cookie() {
        return cookieJar.join("; ");
      },
    });

    let capturedCtx: OrganizerContextValue | null = null;

    vi.doMock("react", async () => {
      const actual = await vi.importActual<typeof import("react")>("react");
      let sIdx = 0;
      let rIdx = 0;
      let currentCtx: unknown = null;
      return {
        ...actual,
        useState: <T>(initial: T | (() => T)) => {
          const idx = sIdx++;
          if (!(idx in states)) {
            states[idx] =
              typeof initial === "function" ? (initial as () => T)() : initial;
          }
          const setter = (val: T | ((prev: T) => T)) => {
            states[idx] =
              typeof val === "function"
                ? (val as (prev: T) => T)(states[idx] as T)
                : val;
          };
          return [states[idx] as T, setter] as const;
        },
        useRef: <T>(initial: T) => {
          const idx = rIdx++;
          if (!refs[idx]) {
            refs[idx] = { current: initial };
          }
          return refs[idx] as { current: T };
        },
        useCallback: <T extends (...args: unknown[]) => unknown>(fn: T) => fn,
        useMemo: <T>(factory: () => T) => factory(),
        useEffect: () => undefined,
        useContext: () => currentCtx,
        createContext: <T>(defaultVal: T) => {
          currentCtx = defaultVal;
          return {
            Provider: ({
              value,
              children,
            }: {
              value: T;
              children: React.ReactNode;
            }) => {
              currentCtx = value;
              capturedCtx = value as OrganizerContextValue;
              return React.createElement("div", null, children);
            },
          };
        },
        _resetHooks: () => {
          sIdx = 0;
          rIdx = 0;
        },
      };
    });

    let apiCallMode: "success" | "error" = "success";
    const apiFetchMock = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 10));
      if (apiCallMode === "error") {
        return new Response(
          JSON.stringify({
            error: "Could not save organizer. Please try again.",
          }),
          { status: 500, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          organizer: "Ahmed",
          created: true,
          organizers: ["Ahmed", "Amine", "Sarah"],
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      );
    });

    vi.doMock("@/lib/api/client", () => ({
      apiFetch: apiFetchMock,
      setActiveOrganizerKind: vi.fn(),
    }));
    vi.doMock("@/lib/supabase/client", () => ({
      getSupabaseBrowserClient: () => {
        const ch = { on: () => ch, subscribe: () => ch };
        return { channel: () => ch, removeChannel: vi.fn() };
      },
    }));

    const reactMod = (await import("react")) as unknown as {
      _resetHooks: () => void;
    };
    const { OrganizerProvider } = await import(
      "@/components/tech/OrganizerContext"
    );

    const renderProvider = (): OrganizerContextValue => {
      reactMod._resetHooks();
      const el = OrganizerProvider({
        organizers: ["Amine", "Sarah"],
        initialOrganizer: "",
        onOrganizersUpdated: refreshed,
        children: null,
      }) as unknown as {
        props: { value: OrganizerContextValue };
      };
      capturedCtx = el.props.value;
      return capturedCtx;
    };

    let ctx = renderProvider();
    expect(ctx.organizers).toEqual(["Amine", "Sarah"]);

    // Fire two concurrent submissions (e.g. Enter + blur race) -> deduplicated to ONE API call
    ctx.setOrganizerSelection({ kind: "other", text: "  Ahmed  " });
    ctx.setOrganizerSelection({ kind: "other", text: "Ahmed" });
    expect(apiFetchMock).toHaveBeenCalledTimes(1);

    await new Promise((r) => setTimeout(r, 30));
    ctx = renderProvider();

    expect(ctx.organizers).toEqual(["Ahmed", "Amine", "Sarah"]);
    expect(ctx.organizer).toBe("Ahmed");
    expect(ctx.organizerKind).toBe("listed");
    expect(ctx.selectValue).toEqual({ kind: "option", value: "Ahmed" });
    expect(ctx.feedback).toEqual({
      variant: "success",
      message: 'Added "Ahmed" to the shared organizers list.',
    });
    expect(localMap.get("hackin_organizer")).toBe("Ahmed");
    expect(localMap.get("hackin_organizer_kind")).toBe("listed");
    expect(refreshed).toHaveBeenCalledTimes(1);

    // Subsequent API error shows clear error message & keeps selection cleared
    apiCallMode = "error";
    ctx.setOrganizerSelection({ kind: "other", text: "FailUser" });
    await new Promise((r) => setTimeout(r, 30));
    ctx = renderProvider();

    expect(ctx.feedback).toEqual({
      variant: "error",
      message: "Could not save organizer. Please try again.",
    });
    expect(ctx.organizer).toBe("");
    expect(ctx.organizers).toEqual(["Ahmed", "Amine", "Sarah"]);
  });

  it("renders TechShell organizer Alert feedback in HTML cleanly", async () => {
    vi.doMock("next/navigation", () => ({
      usePathname: () => "/tech/activities",
      useRouter: () => ({
        push: vi.fn(),
        refresh: vi.fn(),
        prefetch: vi.fn(),
      }),
    }));
    vi.doMock("@/components/shells/LogoutButton", () => ({
      LogoutButton: () =>
        React.createElement("button", { type: "button" }, "Log out"),
    }));
    const { TechShell } = await import("@/components/shells/TechShell");

    const TechShellComponent = TechShell as React.ComponentType<
      Omit<React.ComponentProps<typeof TechShell>, "children"> & {
        children?: React.ReactNode;
      }
    >;
    const html = renderToStaticMarkup(
      React.createElement(
        TechShellComponent,
        {
          roleLabel: "Tech",
          organizers: ["Ahmed", "Amine"],
          initialOrganizer: "Ahmed",
          previewEvaluationState: { state: "closed" },
        },
        React.createElement("div", null, "Activities content"),
      ),
    );
    expect(html).toContain("Ahmed");
    expect(html).toContain('role="combobox"');
    expect(html).toContain("Activities content");
  });
});
