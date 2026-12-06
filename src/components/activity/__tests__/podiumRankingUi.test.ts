import React, { type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UI_TEXT } from "@/lib/i18n";

const stateSlots: unknown[] = [];
const refSlots: Array<{ current: unknown }> = [];
let stateIdx = 0;
let refIdx = 0;

const mockApiFetch = vi.fn();

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    useRef: (initial: unknown) => {
      const idx = refIdx++;
      if (!refSlots[idx]) {
        refSlots[idx] = { current: initial };
      }
      return refSlots[idx];
    },
    useState: (initial: unknown) => {
      const idx = stateIdx++;
      if (!(idx in stateSlots)) {
        stateSlots[idx] =
          typeof initial === "function" ? (initial as () => unknown)() : initial;
      }
      const setState = (next: unknown) => {
        stateSlots[idx] =
          typeof next === "function"
            ? (next as (prev: unknown) => unknown)(stateSlots[idx])
            : next;
      };
      return [stateSlots[idx], setState];
    },
    useCallback: <T extends (...args: unknown[]) => unknown>(fn: T) => fn,
    useMemo: <T>(factory: () => T) => factory(),
  };
});

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    [key: string]: unknown;
  }) => React.createElement("a", { href, ...rest }, children),
}));

vi.mock("@/components/tech/OrganizerContext", () => ({
  useOrganizer: () => ({ organizer: "Hamza", setOrganizer: vi.fn() }),
}));

vi.mock("@/lib/supabase/realtimeClient", () => ({
  useRealtimeChannel: () => ({ state: "live" as const }),
}));

vi.mock("@/lib/api/client", () => ({
  apiFetch: (...args: unknown[]) => mockApiFetch(...args),
  markLocalMutation: vi.fn(),
  shouldSkipRealtimeEcho: () => false,
}));

import { PodiumRanking } from "@/components/activity/PodiumRanking";
import { TeamActivityTable } from "@/components/activity/TeamActivityTable";
import { Select } from "@/components/ui";

function resetHooks() {
  stateSlots.length = 0;
  refSlots.length = 0;
  stateIdx = 0;
  refIdx = 0;
}

function renderHooks<TProps>(
  Comp: (props: TProps) => ReactElement | null,
  props: TProps,
) {
  stateIdx = 0;
  refIdx = 0;
  return Comp(props);
}

type NodeLike = {
  type?: unknown;
  props?: {
    children?: unknown;
    onClick?: (...args: unknown[]) => unknown;
    onChange?: (e: { target: { value: string } }) => unknown;
    [key: string]: unknown;
  };
};

function findNodes(
  node: unknown,
  predicate: (n: NodeLike) => boolean,
  acc: NodeLike[] = [],
): NodeLike[] {
  if (!node || typeof node !== "object") return acc;
  if (Array.isArray(node)) {
    for (const item of node) findNodes(item, predicate, acc);
    return acc;
  }
  const el = node as NodeLike;
  if (predicate(el)) acc.push(el);
  if (el.props?.children !== undefined) {
    findNodes(el.props.children, predicate, acc);
  }
  return acc;
}

function extractCellsFromTree(tree: ReactElement | null) {
  const tableEl = findNodes(tree, (n) => n.type === TeamActivityTable)[0];
  expect(tableEl).toBeDefined();
  const rows = (tableEl?.props?.rows ?? []) as Array<Record<string, unknown>>;
  const columns = (tableEl?.props?.columns ?? []) as Array<{
    key: string;
    header: string;
    cell: (row: Record<string, unknown>) => React.ReactNode;
  }>;
  return { rows, columns };
}

function nodeText(node: unknown): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join(" ");
  if (node && typeof node === "object") {
    return nodeText((node as NodeLike).props?.children);
  }
  return "";
}

const SHARK_PROPS = {
  activity: {
    id: "shark_tank_pitch",
    name: "Shark Tank Pitch",
    rule_type: "ranking" as const,
    params: {
      podium_points: [34, 24, 14],
      participation_points: 4,
      participation_default: "absent" as const,
      absence_points: 0,
    },
    min_points: 0,
    max_points: 34,
    status: "open" as const,
  },
  teams: [
    { number: 1, name: "Team Alpha" },
    { number: 2, name: "Team Beta" },
  ],
  initialStates: [{ team_number: 1, status: "pitched", place: 1, data: {} }],
  initialMovements: [{ team_number: 1, points: 34, entered_by: "Hamza" }],
  initialTotals: [
    { team_number: 1, total: 44 },
    { team_number: 2, total: 10 },
  ],
  currencyShort: "HP",
};

describe("PodiumRanking UI modes", () => {
  beforeEach(() => {
    resetHooks();
    mockApiFetch.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders Shark Tank Pitch with Pitched/Undo only, Team total, clean scale, Close activity, and zero Absent/Finish", () => {
    const html = renderToStaticMarkup(
      React.createElement(PodiumRanking, SHARK_PROPS),
    );

    expect(html).toContain(
      "1st: 34 HP · 2nd: 24 HP · 3rd: 14 HP · Other teams that pitched: 4 HP · Teams that did not pitch: 0 HP",
    );
    expect(html).toContain(UI_TEXT.tech.activities.pitchLiveNote);
    expect(html).toContain("1/2 teams pitched");
    expect(html).toContain("Team total");
    expect(html).toContain("44 HP");
    expect(html).toContain("0–34 HP");
    expect(html).toContain("10 HP");
    expect(html).toContain("Pitched");
    expect(html).toContain("Undo");
    expect(html).toContain("Upcoming");
    expect(html).toContain(">Live<");

    expect(html).not.toContain("Close activity");
    expect(html).not.toContain("Absent");
    expect(html).not.toContain("Finish activity");
    expect(html).not.toContain("Reopen");
    expect(html).not.toContain("default: absent");

    const tree = renderHooks(PodiumRanking, SHARK_PROPS);
    const { rows, columns } = extractCellsFromTree(tree);
    const placeCol = columns.find((c) => c.key === "place");
    expect(placeCol).toBeDefined();

    const cell1 = placeCol!.cell(rows[0]);
    const cell2 = placeCol!.cell(rows[1]);
    const select1 = findNodes(cell1, (n) => n.type === Select)[0];
    const select2 = findNodes(cell2, (n) => n.type === Select)[0];

    expect(select1?.props?.disabled).toBe(false);
    expect(select1?.props?.value).toBe("1");
    expect(select2?.props?.disabled).toBe(true);
    const opts2 = select2?.props?.options as Array<{
      value: string;
      disabled?: boolean;
    }>;
    expect(opts2.find((o) => o.value === "1")?.disabled).toBe(true);
  });

  it("ignores stale out-of-order responses per team and rolls back cleanly on server error", async () => {
    let resolveFirst!: (val: unknown) => void;
    let resolveSecond!: (val: unknown) => void;
    const req1 = new Promise((r) => {
      resolveFirst = r;
    });
    const req2 = new Promise((r) => {
      resolveSecond = r;
    });

    mockApiFetch
      .mockImplementationOnce(async () => req1)
      .mockImplementationOnce(async () => req2);

    let tree = renderHooks(PodiumRanking, SHARK_PROPS);
    let { rows, columns } = extractCellsFromTree(tree);
    const actionCol = columns.find((c) => c.key === "action")!;
    const placeCol = columns.find((c) => c.key === "place")!;

    // Click "Pitched" on Team 2 (seq 1)
    const team2Btn1 = findNodes(
      actionCol.cell(rows[1]),
      (el) => typeof el.props?.onClick === "function",
    )[0];
    team2Btn1?.props?.onClick?.();

    // Immediately assign 2nd place on Team 2 (seq 2) while seq 1 is still in flight
    tree = renderHooks(PodiumRanking, SHARK_PROPS);
    ({ rows, columns } = extractCellsFromTree(tree));
    const team2Select = findNodes(
      columns.find((c) => c.key === "place")!.cell(rows[1]),
      (n) => n.type === Select,
    )[0];
    team2Select?.props?.onChange?.({ target: { value: "2" } });

    // Resolve seq 2 FIRST (+24 HP, place 2, total 34) and let promise chain finish
    resolveSecond({
      ok: true,
      json: async () => ({
        seq: 2,
        updatedRow: {
          teamNumber: 2,
          teamName: "Team Beta",
          status: "pitched",
          place: 2,
          points: 24,
          totalHp: 34,
        },
      }),
    });
    for (let i = 0; i < 6; i++) await Promise.resolve();

    // Resolve stale seq 1 LATER (+4 HP, place null, total 14) -> ignored!
    resolveFirst({
      ok: true,
      json: async () => ({
        seq: 1,
        updatedRow: {
          teamNumber: 2,
          teamName: "Team Beta",
          status: "pitched",
          place: null,
          points: 4,
          totalHp: 14,
        },
      }),
    });
    for (let i = 0; i < 6; i++) await Promise.resolve();

    tree = renderHooks(PodiumRanking, SHARK_PROPS);
    ({ rows } = extractCellsFromTree(tree));
    expect(rows[1]).toMatchObject({
      participating: true,
      place: 2,
      points: 24,
      totalHp: 34,
    });

    // Undo fails with negative-total 409 -> rolls back Team 2 to place 2 (+24 / 34 HP) and renders error Alert
    mockApiFetch.mockResolvedValueOnce({
      ok: false,
      json: async () => ({
        seq: 3,
        error:
          "This change would make the team total negative. Correct the related spending first.",
      }),
    });
    ({ rows, columns } = extractCellsFromTree(tree));
    const team2UndoBtn = findNodes(
      columns.find((c) => c.key === "action")!.cell(rows[1]),
      (el) => typeof el.props?.onClick === "function",
    )[0];
    team2UndoBtn?.props?.onClick?.();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    const rolledTree = renderHooks(PodiumRanking, SHARK_PROPS);
    expect(nodeText(rolledTree)).toContain(
      "This change would make the team total negative. Correct the related spending first.",
    );
    const rolledRows = extractCellsFromTree(rolledTree).rows;
    expect(rolledRows[1]).toMatchObject({
      participating: true,
      place: 2,
      points: 24,
      totalHp: 34,
    });
    expect(placeCol).toBeDefined();
  });

  it("renders Random Object Game (participation_default: present) with live scoring, Team total, and lock-only Close activity", () => {
    const html = renderToStaticMarkup(
      React.createElement(PodiumRanking, {
        activity: {
          id: "random_object_game",
          name: "Random Object Game",
          rule_type: "ranking",
          params: {
            podium_points: [15, 13, 10],
            participation_points: 6,
            participation_default: "present",
            absence_points: 0,
          },
          min_points: 0,
          max_points: 15,
          status: "open",
        },
        teams: [
          { number: 1, name: "Team Alpha" },
          { number: 2, name: "Team Beta" },
          { number: 3, name: "Team Gamma" },
        ],
        initialStates: [
          { team_number: 1, status: "present", place: 1, data: {} },
        ],
        initialMovements: [
          { team_number: 1, points: 15, entered_by: "Hamza" },
          { team_number: 2, points: 6, entered_by: "Hamza" },
          { team_number: 3, points: 6, entered_by: "Hamza" },
        ],
        initialTotals: [
          { team_number: 1, total: 15 },
          { team_number: 2, total: 6 },
          { team_number: 3, total: 6 },
        ],
        currencyShort: "HP",
      }),
    );

    expect(html).toContain(UI_TEXT.tech.activities.rankingLiveNote);
    expect(html).toContain("0–15 HP");
    expect(html).toContain("Podium");
    expect(html).toContain("Mark all as played");
    expect(html).toContain("3/3 teams present");
    expect(html).toContain(">Team total<");
    expect(html).toContain(">Live<");
    expect(html).not.toContain("Close activity");
    expect(html).not.toContain("Finish activity");
    expect(html).not.toContain("Reopen");

    // Before any movement is saved in Random Object Game, Points matches DB (0 HP)
    const freshHtml = renderToStaticMarkup(
      React.createElement(PodiumRanking, {
        activity: {
          id: "random_object_game",
          name: "Random Object Game",
          rule_type: "ranking",
          params: {
            podium_points: [15, 13, 10],
            participation_points: 6,
            participation_default: "present",
            absence_points: 0,
          },
          min_points: 0,
          max_points: 15,
          status: "open",
        },
        teams: [{ number: 1, name: "Team Alpha" }],
        initialStates: [],
        initialMovements: [],
        initialTotals: [{ team_number: 1, total: 0 }],
        currencyShort: "HP",
      }),
    );
    expect(freshHtml).not.toContain("+6 HP");
  });
});
