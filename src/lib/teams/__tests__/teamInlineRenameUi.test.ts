import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TeamDashboardPayload } from "@/lib/team/historyService";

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

describe("Participant TeamDashboard inline team rename", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it("supports clicking team name to edit, cancelling back to original, validation/duplicate errors, and saving while preserving team data", async () => {
    const states: unknown[] = [];
    const routerRefresh = vi.fn();
    let apiMode: "ok" | "duplicate" = "ok";

    const apiFetchMock = vi.fn(async () => {
      if (apiMode === "duplicate") {
        return new Response(
          JSON.stringify({ error: "This name is already taken." }),
          { status: 409, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          team: { number: 3, name: "Horizon 9" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    vi.doMock("next/navigation", () => ({
      useRouter: () => ({
        push: vi.fn(),
        replace: vi.fn(),
        refresh: routerRefresh,
      }),
    }));
    vi.doMock("next/link", () => ({
      default: ({
        href,
        children,
      }: {
        href: string;
        children: React.ReactNode;
      }) => React.createElement("a", { href }, children),
    }));
    vi.doMock("@/lib/supabase/realtimeClient", () => ({
      useRealtimeChannel: () => "live" as const,
    }));
    vi.doMock("@/lib/api/client", () => ({
      apiFetch: apiFetchMock,
    }));

    vi.doMock("react", async () => {
      const actual = await vi.importActual<typeof import("react")>("react");
      let idx = 0;
      return {
        ...actual,
        useState: <T>(initial: T | (() => T)) => {
          const i = idx++;
          if (!(i in states)) {
            states[i] =
              typeof initial === "function" ? (initial as () => T)() : initial;
          }
          const setter = (next: T | ((prev: T) => T)) => {
            states[i] =
              typeof next === "function"
                ? (next as (prev: T) => T)(states[i] as T)
                : next;
          };
          return [states[i] as T, setter] as const;
        },
        useCallback: <T extends (...args: unknown[]) => unknown>(fn: T) => fn,
        useId: () => "team-rename-input",
        _reset: () => {
          idx = 0;
        },
      };
    });

    const reactMod = (await import("react")) as unknown as {
      _reset: () => void;
    };
    const { TeamDashboard } = await import("@/components/team/TeamDashboard");

    const initialData: TeamDashboardPayload = {
      eventName: "HackIn9",
      labels: {
        currency_short: "HP",
        currency_name: "Hack Points",
        team: "Team",
      },
      team: { number: 3, name: "Pioneers" },
      members: [{ id: 10, name: "Lina" }],
      total: 85,
      activities: [
        {
          activityId: "a1",
          activityName: "Check-in",
          sortOrder: 1,
          ruleType: "member_validation",
          resultText: "Complete",
          statusLabel: "Done",
          done: true,
          points: 20,
          movements: [],
        },
      ],
      otherEntries: [],
      presentationOrder: {
        position: 3,
        ordinal: "3rd",
        totalSlots: 10,
        slotNumber: 3,
        startTime: "14:20",
        origin: "purchase",
        status: "upcoming",
        extraSeconds: 0,
        grantedTimeLabel: "5 min",
      },
    };

    const render = () => {
      reactMod._reset();
      return TeamDashboard({ initialData });
    };

    // 1. Initial participant view renders clickable team name trigger
    let tree = render();
    const clickNameBtn = findAll(
      tree,
      (el) =>
        el.type === "button" &&
        typeof el.props?.["aria-label"] === "string" &&
        String(el.props["aria-label"]).startsWith("Change team name:"),
    )[0];
    expect(clickNameBtn).toBeDefined();
    expect(clickNameBtn?.props?.["aria-label"]).toContain("3 · Pioneers");

    // 2. Clicking switches to inline input pre-filled with "Pioneers" + Save/Cancel buttons
    (clickNameBtn!.props!.onClick as () => void)();
    tree = render();
    const inputs = findAll(
      tree,
      (el) => typeof el.type === "function" && el.props?.label === "Team name",
    );
    expect(inputs).toHaveLength(1);
    expect(inputs[0]?.props?.value).toBe("Pioneers");

    const saveBtn = findAll(
      tree,
      (el) => el.props?.type === "submit",
    )[0];
    const cancelBtn = findAll(
      tree,
      (el) =>
        el.props?.type === "button" && el.props?.children === "Cancel",
    )[0];
    expect(saveBtn).toBeDefined();
    expect(cancelBtn).toBeDefined();

    // 3. Edit text then click Cancel -> restores original "Pioneers" without calling API
    (inputs[0]!.props!.onChange as (e: { target: { value: string } }) => void)({
      target: { value: "Temp Draft" },
    });
    (cancelBtn!.props!.onClick as () => void)();
    tree = render();
    expect(apiFetchMock).not.toHaveBeenCalled();
    expect(
      findAll(
        tree,
        (el) =>
          el.type === "button" &&
          String(el.props?.["aria-label"] ?? "").includes("3 · Pioneers"),
      ),
    ).toHaveLength(1);

    // 4. Re-open edit, submit whitespace-only -> client validation blocks API call & displays error
    const reopenBtn = findAll(tree, (el) =>
      String(el.props?.["aria-label"] ?? "").startsWith("Change team name:"),
    )[0];
    (reopenBtn!.props!.onClick as () => void)();
    tree = render();
    let inputEl = findAll(
      tree,
      (el) => typeof el.type === "function" && el.props?.label === "Team name",
    )[0];
    (inputEl!.props!.onChange as (e: { target: { value: string } }) => void)({
      target: { value: "   " },
    });
    tree = render();
    let formEl = findAll(tree, (el) => el.type === "form")[0];
    await (formEl!.props!.onSubmit as (e: { preventDefault: () => void }) => Promise<void>)({
      preventDefault: () => undefined,
    });
    expect(apiFetchMock).not.toHaveBeenCalled();
    tree = render();
    inputEl = findAll(
      tree,
      (el) => typeof el.type === "function" && el.props?.label === "Team name",
    )[0];
    expect(inputEl?.props?.error).toBe("Enter a team name.");

    // 5. Duplicate name from server (409) stays editable and renders error
    apiMode = "duplicate";
    (inputEl!.props!.onChange as (e: { target: { value: string } }) => void)({
      target: { value: "Bravo" },
    });
    tree = render();
    formEl = findAll(tree, (el) => el.type === "form")[0];
    (formEl!.props!.onSubmit as (e: { preventDefault: () => void }) => void)({
      preventDefault: () => undefined,
    });
    await new Promise((r) => setTimeout(r, 15));
    expect(apiFetchMock).toHaveBeenCalledTimes(1);
    tree = render();
    inputEl = findAll(
      tree,
      (el) => typeof el.type === "function" && el.props?.label === "Team name",
    )[0];
    expect(inputEl?.props?.error).toBe("This name is already taken.");

    // 6. Valid name ("  Horizon   9  ") saves via PATCH /api/team/name with expectedCurrentName,
    // updates team name immediately, keeps total (85 HP) + activities + #3 presentation order,
    // shows success feedback, and refreshes router.
    apiMode = "ok";
    (inputEl!.props!.onChange as (e: { target: { value: string } }) => void)({
      target: { value: "  Horizon   9  " },
    });
    tree = render();
    formEl = findAll(tree, (el) => el.type === "form")[0];
    (formEl!.props!.onSubmit as (e: { preventDefault: () => void }) => void)({
      preventDefault: () => undefined,
    });
    await new Promise((r) => setTimeout(r, 15));

    expect(apiFetchMock).toHaveBeenCalledTimes(2);
    const [, secondInit] = apiFetchMock.mock.calls[1] as unknown as [
      string,
      RequestInit,
    ];
    expect(secondInit.method).toBe("PATCH");
    expect(JSON.parse(String(secondInit.body))).toEqual({
      name: "Horizon 9",
      expectedCurrentName: "Pioneers",
    });

    tree = render();
    const updatedBtn = findAll(
      tree,
      (el) =>
        el.type === "button" &&
        String(el.props?.["aria-label"] ?? "").includes("3 · Horizon 9"),
    )[0];
    expect(updatedBtn).toBeDefined();
    expect(JSON.stringify(tree)).toContain('Team name updated to \\"Horizon 9\\".');
    expect(JSON.stringify(tree)).toContain("85 HP");
    expect(JSON.stringify(tree)).toContain("Your team is scheduled to present 3rd.");
    expect(routerRefresh).toHaveBeenCalledTimes(1);
  });
});
