import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Select, type SelectOtherValue } from "@/components/ui/Select";
import { requireOrganizerInTx } from "@/lib/activities/requireOrganizer";
import {
  invalidateOrganizersCache,
  verifyOrganizerCached,
} from "@/lib/activities/organizersCache";
import { validateFreeOrganizerName } from "@/lib/activities/organizerValidation";
import {
  apiFetch,
  getActiveOrganizerKind,
  resetLoadingTasksForTest,
  setActiveOrganizerKind,
} from "@/lib/api/client";
import type { TxClient } from "@/lib/movements/cancellations";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("@/lib/supabase/realtimeClient", () => ({
  useRealtimeChannel: () => ({ state: "live" as const }),
}));

type ElementNode = {
  type: unknown;
  props?: Record<string, unknown> & { children?: unknown };
};

function findAll(
  node: unknown,
  predicate: (el: ElementNode) => boolean,
): ElementNode[] {
  const hits: ElementNode[] = [];
  if (!node || typeof node !== "object") return hits;
  if (Array.isArray(node)) {
    for (const item of node) hits.push(...findAll(item, predicate));
    return hits;
  }
  const el = node as ElementNode;
  if (predicate(el)) hits.push(el);
  if (el.props?.children !== undefined) {
    hits.push(...findAll(el.props.children, predicate));
  }
  return hits;
}

describe("Select with allowOther", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
    setActiveOrganizerKind("listed");
    resetLoadingTasksForTest();
  });

  afterEach(() => {
    vi.doUnmock("react");
    setActiveOrganizerKind("listed");
    resetLoadingTasksForTest();
  });

  it("renders list, input, invalid, and confirmed states cleanly with Arabic RTL support", () => {
    const listHtml = renderToStaticMarkup(
      React.createElement(
        Select,
        {
          label: "Organizer",
          allowOther: true,
          otherLabel: "Other...",
          value: { kind: "option", value: "Hamza" },
          initialOpen: true,
          onChange: () => undefined,
        },
        React.createElement("option", { key: "Hamza", value: "Hamza" }, "Hamza"),
        React.createElement("option", { key: "Sarah", value: "Sarah" }, "Sarah"),
      ),
    );
    expect(listHtml).toContain("Other...");
    expect(listHtml).toContain("Hamza");

    const inputHtml = renderToStaticMarkup(
      React.createElement(
        Select,
        {
          label: "Organizer",
          allowOther: true,
          initialOtherEditing: true,
          otherPlaceholder: "Organizer name",
          value: { kind: "other", text: "" },
          onChange: () => undefined,
        },
        React.createElement("option", { value: "Hamza" }, "Hamza"),
      ),
    );
    expect(inputHtml).toContain('aria-label="Other, type a value"');
    expect(inputHtml).toContain('dir="auto"');
    expect(inputHtml).toContain('aria-label="Back to list"');

    const confirmedHtml = renderToStaticMarkup(
      React.createElement(
        Select,
        {
          label: "Organizer",
          allowOther: true,
          value: { kind: "other", text: "طارق بن علي" },
          onChange: () => undefined,
        },
        React.createElement("option", { value: "Hamza" }, "Hamza"),
      ),
    );
    expect(confirmedHtml).toContain("طارق بن علي");
    expect(confirmedHtml).toContain('aria-label="Edit"');
    expect(confirmedHtml).toContain('aria-label="Back to list"');
  });

  it("switches to input when Other... is clicked, never passes 'Other' to parent, validates inline, edits confirmed text, and resets via Back to list", async () => {
    const states: unknown[] = [];
    let currentValue: SelectOtherValue = { kind: "option", value: "Hamza" };
    const onChangeSpy = vi.fn((next: SelectOtherValue) => {
      currentValue = next;
    });

    vi.doMock("react", async () => {
      const actual = await vi.importActual<typeof import("react")>("react");
      let slot = 0;
      return {
        ...actual,
        useState: <T>(initial: T | (() => T)) => {
          const idx = slot++;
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
        useCallback: <T extends (...args: unknown[]) => unknown>(fn: T) => fn,
        useMemo: <T>(factory: () => T) => factory(),
        useEffect: () => undefined,
        useRef: <T>(val: T) => ({ current: val }),
        useId: () => "sel-test",
        _resetSlot: () => {
          slot = 0;
        },
      };
    });

    const reactMod = (await import("react")) as unknown as {
      _resetSlot: () => void;
    };
    const { Select: MockSelect } = await import("@/components/ui/Select");

    const renderSelect = () => {
      reactMod._resetSlot();
      return MockSelect({
        label: "Organizer",
        allowOther: true,
        otherLabel: "Other...",
        otherValidate: (raw) => {
          const check = validateFreeOrganizerName(raw);
          return check.ok ? null : check.error;
        },
        value: currentValue,
        onChange: onChangeSpy,
        initialOpen: true,
        children: React.createElement("option", { value: "Hamza" }, "Hamza"),
      });
    };

    // 1. Pick "Other..." from list -> parent receives { kind: "other", text: "" } (NEVER "Other")
    let tree = renderSelect();
    const otherOpt = findAll(
      tree,
      (el) => el.type === "button" && el.props?.role === "option",
    ).find((b) => JSON.stringify(b.props?.children).includes("Other..."));
    expect(otherOpt).toBeDefined();
    (otherOpt!.props!.onClick as () => void)();
    expect(currentValue).toEqual({ kind: "other", text: "" });
    expect(onChangeSpy).not.toHaveBeenCalledWith("Other");

    // 2. Render input mode -> reject empty / invalid ("A") with alert error
    tree = renderSelect();
    let inputEl = findAll(tree, (el) => el.type === "input")[0];
    expect(inputEl?.props?.["aria-label"]).toBe("Other, type a value");
    (inputEl!.props!.onChange as (e: { target: { value: string } }) => void)({
      target: { value: "A" },
    });
    tree = renderSelect();
    inputEl = findAll(tree, (el) => el.type === "input")[0];
    (inputEl!.props!.onKeyDown as (e: { key: string; preventDefault: () => void }) => void)({
      key: "Enter",
      preventDefault: () => undefined,
    });
    tree = renderSelect();
    const alertEls = findAll(tree, (el) => el.props?.role === "alert");
    expect(alertEls.length).toBeGreaterThan(0);
    expect(currentValue).toEqual({ kind: "other", text: "" });

    // 3. Enter valid Arabic organizer name and press Enter -> confirmed display with Edit + Back to list
    inputEl = findAll(tree, (el) => el.type === "input")[0];
    (inputEl!.props!.onChange as (e: { target: { value: string } }) => void)({
      target: { value: "  طارق بن علي  " },
    });
    tree = renderSelect();
    inputEl = findAll(tree, (el) => el.type === "input")[0];
    (inputEl!.props!.onKeyDown as (e: { key: string; preventDefault: () => void }) => void)({
      key: "Enter",
      preventDefault: () => undefined,
    });
    expect(currentValue).toEqual({ kind: "other", text: "طارق بن علي" });

    // 4. Click Edit -> reopens input prefilled with "طارق بن علي"
    tree = renderSelect();
    const editBtn = findAll(
      tree,
      (el) => el.type === "button" && el.props?.["aria-label"] === "Edit",
    )[0];
    expect(editBtn).toBeDefined();
    (editBtn!.props!.onClick as () => void)();
    tree = renderSelect();
    inputEl = findAll(tree, (el) => el.type === "input")[0];
    expect(inputEl?.props?.value).toBe("طارق بن علي");

    // 5. Click "Back to list" -> resets to empty option without keeping previous text
    const backBtn = findAll(
      tree,
      (el) =>
        el.type === "button" && el.props?.["aria-label"] === "Back to list",
    )[0];
    (backBtn!.props!.onClick as () => void)();
    expect(currentValue).toEqual({ kind: "option", value: "" });
  });
});

describe("organizer verification and apiFetch propagation", () => {
  beforeEach(() => {
    invalidateOrganizersCache();
    setActiveOrganizerKind("listed");
  });

  afterEach(() => {
    invalidateOrganizersCache();
    setActiveOrganizerKind("listed");
  });

  it("apiFetch automatically sends organizerKind: 'other' + header when active organizer is free-text", async () => {
    setActiveOrganizerKind("other");
    expect(getActiveOrganizerKind()).toBe("other");

    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    await apiFetch(
      "/api/tech/movements/manual",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ teamNumber: 1, points: 5, organizer: "طارق" }),
      },
      fetchMock as unknown as typeof fetch,
    );

    const [, initArg] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const sentHeaders = new Headers(initArg.headers);
    expect(sentHeaders.get("x-organizer-kind")).toBe("other");
    expect(JSON.parse(String(initArg.body))).toEqual({
      teamNumber: 1,
      points: 5,
      organizer: "طارق",
      organizerKind: "other",
    });
  });

  it("requireOrganizerInTx & verifyOrganizerCached accept listed organizers and validated free names with organizerKind='other' without DB/cache writes", async () => {
    const queries: string[] = [];
    const tx: TxClient = {
      async query<T>(sql: string) {
        queries.push(sql.trim());
        if (sql.includes("FROM organizers")) {
          return { rows: [{ name: "Hamza" }] as T[], rowCount: 1 };
        }
        throw new Error(`Unexpected SQL: ${sql}`);
      },
    };

    // Free organizer with organizerKind: 'other' NEVER queries or inserts into organizers table
    await expect(
      requireOrganizerInTx(tx, "  طارق-1  ", { organizerKind: "other" }),
    ).resolves.toBe("طارق-1");
    expect(queries).toHaveLength(0);

    await expect(
      verifyOrganizerCached("Sarah Guest", {
        organizerKind: "other",
        loader: async () => {
          throw new Error("Should not call loader");
        },
      }),
    ).resolves.toBe("Sarah Guest");

    // Empty / invalid / >40 chars / disallowed symbols refused cleanly
    await expect(
      requireOrganizerInTx(tx, " ", { organizerKind: "other" }),
    ).rejects.toMatchObject({ code: "INVALID_ORGANIZER", status: 400 });
    await expect(
      requireOrganizerInTx(tx, "A", { organizerKind: "other" }),
    ).rejects.toMatchObject({ code: "INVALID_ORGANIZER", status: 400 });
    await expect(
      requireOrganizerInTx(tx, "A".repeat(41), { organizerKind: "other" }),
    ).rejects.toMatchObject({ code: "INVALID_ORGANIZER", status: 400 });
    await expect(
      requireOrganizerInTx(tx, "Bad@Org!", { organizerKind: "other" }),
    ).rejects.toMatchObject({ code: "INVALID_ORGANIZER", status: 400 });

    // Unlisted organizer WITHOUT organizerKind: 'other' is refused
    await expect(requireOrganizerInTx(tx, "Sarah Guest")).rejects.toMatchObject({
      code: "INVALID_ORGANIZER",
      status: 400,
    });
    // Listed organizer succeeds
    await expect(requireOrganizerInTx(tx, "Hamza")).resolves.toBe("Hamza");
  });
});

describe("manual point addition with Other activity text", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("saves typed Arabic/English label in point_movements (kind 'manual') without inserting into activities", async () => {
    const queries: Array<{ sql: string; params: unknown[] }> = [];
    const mockBroadcast = vi.fn();

    vi.doMock("server-only", () => ({}));
    vi.doMock("@/lib/cache/serverCache", () => ({
      ShortTtlCache: class {
        get() {
          return undefined;
        }
        set() {}
      },
      invalidateScoreCaches: vi.fn(),
    }));
    vi.doMock("@/lib/supabase/realtime", () => ({
      broadcastRealtimeEvent: (...args: unknown[]) => mockBroadcast(...args),
    }));
    vi.doMock("@/lib/db/pg", () => ({
      withPgTransaction: async <T>(fn: (tx: TxClient) => Promise<T>) =>
        fn({
          async query<R>(raw: string, params: unknown[] = []) {
            const sql = raw.replace(/\s+/g, " ").trim();
            queries.push({ sql, params });
            if (sql.includes("FROM teams WHERE number = $1")) {
              return { rows: [{ number: 1 }] as R[], rowCount: 1 };
            }
            if (sql.startsWith("INSERT INTO point_movements")) {
              return { rows: [{ id: 99 }] as R[], rowCount: 1 };
            }
            throw new Error(`Unexpected SQL: ${sql}`);
          },
        }),
    }));

    const { createManualMovement } = await import("@/lib/movements/service");

    const res = await createManualMovement({
      teamNumber: 1,
      activityId: null,
      label: "مسابقة خاصة 1",
      points: 10,
      organizer: "طارق بن علي",
      organizerKind: "other",
    });

    expect(res).toEqual({ movementId: 99, teamNumber: 1, points: 10 });
    expect(queries.some((q) => q.sql.includes("INSERT INTO activities"))).toBe(
      false,
    );
    expect(queries.some((q) => q.sql.includes("INSERT INTO organizers"))).toBe(
      false,
    );
    const insertMov = queries.find((q) =>
      q.sql.startsWith("INSERT INTO point_movements"),
    );
    expect(insertMov?.params).toEqual([
      1,
      10,
      null,
      "مسابقة خاصة 1",
      JSON.stringify({ manual: true }),
      "طارق بن علي",
    ]);

    // Empty manual label with activityId=null is refused
    await expect(
      createManualMovement({
        teamNumber: 1,
        activityId: null,
        label: "  ",
        points: 5,
        organizer: "طارق بن علي",
        organizerKind: "other",
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("renders CorrectionsView Activity field with allowOther and no plain 'other' option", async () => {
    const { CorrectionsView } = await import(
      "@/components/tech/CorrectionsView"
    );
    const html = renderToStaticMarkup(
      React.createElement(CorrectionsView, {
        currencyShort: "HP",
        teams: [{ number: 1, name: "Team Alpha" }],
        activities: [{ id: "shark_tank_pitch", name: "Shark Tank Pitch" }],
        initialLedger: null,
      }),
    );

    expect(html).toContain("Shark Tank Pitch");
    expect(html).not.toContain('value="other"');
  });
});
