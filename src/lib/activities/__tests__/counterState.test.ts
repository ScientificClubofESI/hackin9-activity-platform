import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import type { TxClient, TxQueryResult } from "@/lib/movements/cancellations";
import { NEGATIVE_TOTAL_MESSAGE, mapPgError } from "@/lib/movements/errors";
import {
  extractCounterTargetsAndLegacy,
  loadCounterSnapshotFast,
  setTeamTargetDigitsInTx,
  type CounterSnapshot,
} from "../counterState";

interface FakeMovementRow {
  id: number;
  team_number: number;
  kind: "activity" | "slot_purchase" | "time_purchase" | "transfer" | "manual";
  points: number;
  activity_id: string | null;
  result: Record<string, unknown>;
  rule_snapshot: Record<string, unknown> | null;
  entered_by: string;
  replaces_id: number | null;
  status: "active" | "cancelled";
  cancelled_by: string | null;
  cancelled_at: string | null;
}

interface FakeCounterDb {
  activity: {
    id: string;
    name: string;
    rule_type: "capped_counter";
    params: {
      points_per_unit: number;
      unit_label: string;
      max_units: number;
      cap_scope: "per_target" | "per_team";
      cap_points: number;
      floor_points: number;
    };
    min_points: number;
    max_points: number;
    status: "open" | "finished";
    finished_at: string | null;
  };
  teams: Array<{ number: number; name: string }>;
  movements: FakeMovementRow[];
  states: Array<{ team_number: number; status: string | null; data: unknown }>;
  nextId: number;
}

function createFakeCounterEnv(options?: {
  status?: "open" | "finished";
  capScope?: "per_target" | "per_team";
  capPoints?: number;
  pointsPerUnit?: number;
  maxUnits?: number;
  teams?: Array<{ number: number; name: string }>;
  initialMovements?: Array<Partial<FakeMovementRow>>;
  initialStates?: Array<{ team_number: number; status: string | null; data: unknown }>;
}) {
  const teams = options?.teams ?? [
    { number: 1, name: "Team Alpha" },
    { number: 2, name: "Team Bravo" },
    { number: 3, name: "Team Charlie" },
    { number: 4, name: "Team Delta" },
    { number: 5, name: "Team Echo" },
    { number: 6, name: "Team Foxtrot" },
    { number: 7, name: "Team Golf" },
    { number: 8, name: "Team Hotel" },
    { number: 9, name: "Team India" },
    { number: 10, name: "Team Juliet" },
    { number: 11, name: "Team Kilo" },
  ];

  const capScope = options?.capScope ?? "per_target";
  const pointsPerUnit = options?.pointsPerUnit ?? 2;
  const maxUnits = options?.maxUnits ?? 4;
  const capPoints = options?.capPoints ?? 8;
  const maxPoints =
    capScope === "per_target" ? Math.max(0, teams.length - 1) * capPoints : capPoints;

  const db: FakeCounterDb = {
    activity: {
      id: "secret_card_deduction",
      name: "Secret Card Deduction",
      rule_type: "capped_counter",
      params: {
        points_per_unit: pointsPerUnit,
        unit_label: "correct digit",
        max_units: maxUnits,
        cap_scope: capScope,
        cap_points: capPoints,
        floor_points: 0,
      },
      min_points: 0,
      max_points: maxPoints,
      status: options?.status ?? "open",
      finished_at: options?.status === "finished" ? "2026-04-12T12:00:00Z" : null,
    },
    teams,
    movements: (options?.initialMovements ?? []).map((m, idx) => ({
      id: m.id ?? idx + 1,
      team_number: m.team_number ?? 1,
      kind: m.kind ?? "activity",
      points: m.points ?? 0,
      activity_id:
        m.activity_id === undefined ? "secret_card_deduction" : m.activity_id,
      result: m.result ?? {},
      rule_snapshot: m.rule_snapshot ?? null,
      entered_by: m.entered_by ?? "Hamza",
      replaces_id: m.replaces_id ?? null,
      status: m.status ?? "active",
      cancelled_by: m.cancelled_by ?? null,
      cancelled_at: m.cancelled_at ?? null,
    })),
    states: [...(options?.initialStates ?? [])],
    nextId:
      (options?.initialMovements ?? []).reduce(
        (max, m, idx) => Math.max(max, m.id ?? idx + 1),
        0,
      ) + 1,
  };

  function totalForTeam(teamNumber: number): number {
    return db.movements
      .filter((m) => m.team_number === teamNumber && m.status === "active")
      .reduce((acc, m) => acc + m.points, 0);
  }

  function earnedForTeam(teamNumber: number, excludeId: number | null = null): number {
    return db.movements
      .filter(
        (m) =>
          m.team_number === teamNumber &&
          m.kind === "activity" &&
          m.status === "active" &&
          m.points > 0 &&
          (excludeId === null || m.id !== excludeId),
      )
      .reduce((acc, m) => acc + m.points, 0);
  }

  const queries: Array<{ sql: string; params: unknown[] }> = [];

  async function runQuery<R extends Record<string, unknown>>(
    sql: string,
    params: unknown[] = [],
  ): Promise<{ rows: R[] }> {
      queries.push({ sql, params });
      const s = sql.replace(/\s+/g, " ").trim();

      if (s.startsWith("WITH act AS")) {
        const [activityId] = params as [string];
        if (activityId !== db.activity.id) {
          return {
            rows: [
              {
                activity: null,
                teams: db.teams,
                movements: [],
                states: [],
                totals: [],
                earned: [],
              } as unknown as R,
            ],
          };
        }
        const activeMovs = db.movements
          .filter((m) => m.activity_id === activityId && m.status === "active")
          .map((m) => ({
            team_number: m.team_number,
            points: m.points,
            result: m.result,
          }));
        const totals = db.teams.map((t) => ({
          team_number: t.number,
          total: totalForTeam(t.number),
        }));
        const earned = db.teams.map((t) => ({
          team_number: t.number,
          earned: earnedForTeam(t.number),
        }));
        return {
          rows: [
            {
              activity: db.activity,
              teams: db.teams,
              movements: activeMovs,
              states: db.states,
              totals,
              earned,
            } as unknown as R,
          ],
        };
      }

      if (s.includes("FROM teams WHERE number = $1")) {
        const [teamNumber] = params as [number];
        const found = db.teams.filter((t) => t.number === teamNumber);
        return { rows: found as unknown as R[] };
      }

      if (s.includes("SELECT number, name FROM teams ORDER BY number ASC")) {
        const sorted = [...db.teams].sort((a, b) => a.number - b.number);
        return { rows: sorted as unknown as R[] };
      }

      if (s.includes("FROM activities WHERE id = $1")) {
        const [id] = params as [string];
        return {
          rows:
            id === db.activity.id
              ? ([db.activity] as unknown as R[])
              : ([] as R[]),
        };
      }

      if (
        s.includes("FROM point_movements") &&
        s.includes("activity_id = $1") &&
        s.includes("team_number = $2") &&
        s.includes("status = 'active'")
      ) {
        const [activityId, teamNumber] = params as [string, number];
        const found = db.movements.filter(
          (m) =>
            m.activity_id === activityId &&
            m.team_number === teamNumber &&
            m.kind === "activity" &&
            m.status === "active",
        );
        return { rows: found.slice(0, 1) as unknown as R[] };
      }

      if (s.includes("FROM activity_team_state WHERE activity_id = $1 AND team_number = $2")) {
        const [, teamNumber] = params as [string, number];
        const found = db.states.filter((st) => st.team_number === teamNumber);
        return { rows: found.slice(0, 1) as unknown as R[] };
      }

      if (s.includes("COALESCE(SUM(points), 0)::integer AS earned FROM point_movements")) {
        const [teamNumber, excludeId] = params as [number, number | null | undefined];
        return {
          rows: [
            {
              earned: earnedForTeam(
                teamNumber,
                excludeId == null ? null : Number(excludeId),
              ),
            } as unknown as R,
          ],
        };
      }

      if (s.startsWith("UPDATE point_movements SET status = 'cancelled'")) {
        const [movId, org] = params as [number, string];
        const row = db.movements.find((m) => m.id === movId && m.status === "active");
        if (row) {
          row.status = "cancelled";
          row.cancelled_by = org;
          row.cancelled_at = "2026-04-12T10:05:00Z";
        }
        return { rows: [] as R[] };
      }

      if (s.startsWith("INSERT INTO point_movements")) {
        const [
          teamNumber,
          points,
          activityId,
          resultJson,
          ruleSnapshotJson,
          enteredBy,
          replacesId,
        ] = params as [
          number,
          number,
          string,
          string,
          string,
          string,
          number | undefined,
        ];
        const newRow: FakeMovementRow = {
          id: db.nextId++,
          team_number: teamNumber,
          kind: "activity",
          points,
          activity_id: activityId,
          result: JSON.parse(resultJson) as Record<string, unknown>,
          rule_snapshot: JSON.parse(ruleSnapshotJson) as Record<string, unknown>,
          entered_by: enteredBy,
          replaces_id: replacesId ?? null,
          status: "active",
          cancelled_by: null,
          cancelled_at: null,
        };
        db.movements.push(newRow);
        return { rows: [{ id: newRow.id } as unknown as R] };
      }

      if (s.startsWith("INSERT INTO activity_team_state")) {
        const [, teamNumber, status, dataJson] = params as [
          string,
          number,
          string,
          string,
        ];
        const parsedData = JSON.parse(dataJson) as unknown;
        const existing = db.states.find((st) => st.team_number === teamNumber);
        if (existing) {
          existing.status = status;
          existing.data = parsedData;
        } else {
          db.states.push({ team_number: teamNumber, status, data: parsedData });
        }
        return { rows: [] as R[] };
      }

      if (s.includes("FROM team_totals WHERE team_number = $1")) {
        const [teamNumber] = params as [number];
        return { rows: [{ total: totalForTeam(teamNumber) } as unknown as R] };
      }

      if (s.startsWith("UPDATE activities SET status = 'finished'")) {
        db.activity.status = "finished";
        db.activity.finished_at = "2026-04-12T12:00:00Z";
        return { rows: [db.activity as unknown as R] };
      }

      throw new Error(`Unhandled SQL in fake counter env: ${s}`);
  }

  const tx: TxClient = {
    async query<T = Record<string, unknown>>(
      sql: string,
      params: unknown[] = [],
    ): Promise<TxQueryResult<T>> {
      const res = await runQuery<T & Record<string, unknown>>(sql, params);
      return { rows: res.rows, rowCount: res.rows.length };
    },
  };

  return { db, tx, queries, totalForTeam };
}

describe("targeted Secret Card Deduction counter state", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("accumulates points across multiple target teams, caps per target, and chains replaces_id cleanly", async () => {
    const env = createFakeCounterEnv();

    // Team 1 finds 2 digits of Team 4 => 4 HP
    const first = await setTeamTargetDigitsInTx(
      env.tx,
      "secret_card_deduction",
      1,
      4,
      2,
      "Hamza",
      { ceilingOverride: 100 },
    );
    expect(first.updatedRow.targets).toEqual({ 4: 2 });
    expect(first.updatedRow.totalDigits).toBe(2);
    expect(first.updatedRow.points).toBe(4);
    expect(first.updatedRow.computedPoints).toBe(4);
    expect(first.updatedRow.totalHp).toBe(4);

    // Team 1 also finds 1 digit of Team 6 => total 3 digits => 6 HP (cancels id 1, replaces_id = 1)
    const second = await setTeamTargetDigitsInTx(
      env.tx,
      "secret_card_deduction",
      1,
      6,
      1,
      "Hamza",
      { ceilingOverride: 100 },
    );
    expect(second.updatedRow.targets).toEqual({ 4: 2, 6: 1 });
    expect(second.updatedRow.totalDigits).toBe(3);
    expect(second.updatedRow.points).toBe(6);
    expect(second.updatedRow.totalHp).toBe(6);

    const active = env.db.movements.filter((m) => m.status === "active");
    expect(active).toHaveLength(1);
    expect(active[0].replaces_id).toBe(1);
    expect(active[0].result).toMatchObject({
      digitsByTarget: { "4": 2, "6": 1 },
      totalDigits: 3,
      computedPoints: 6,
    });
    expect(env.db.movements[0].status).toBe("cancelled");

    // Decreasing Team 4 to 0 removes Team 4 and updates Team 1 to 2 HP
    const clearedOne = await setTeamTargetDigitsInTx(
      env.tx,
      "secret_card_deduction",
      1,
      4,
      0,
      "Hamza",
      { ceilingOverride: 100 },
    );
    expect(clearedOne.updatedRow.targets).toEqual({ 6: 1 });
    expect(clearedOne.updatedRow.totalDigits).toBe(1);
    expect(clearedOne.updatedRow.points).toBe(2);

    // Clearing the final target cancels active movement without inserting a 0-point movement
    const clearedAll = await setTeamTargetDigitsInTx(
      env.tx,
      "secret_card_deduction",
      1,
      6,
      0,
      "Hamza",
      { ceilingOverride: 100 },
    );
    expect(clearedAll.updatedRow.targets).toEqual({});
    expect(clearedAll.updatedRow.totalDigits).toBe(0);
    expect(clearedAll.updatedRow.points).toBe(0);
    expect(env.db.movements.filter((m) => m.status === "active")).toHaveLength(0);
    expect(env.db.movements).toHaveLength(3);
  });

  it("enforces max_units, forbids guessing own team, and supports per_team global cap scope", async () => {
    const env = createFakeCounterEnv({ capScope: "per_team", capPoints: 10 });

    await expect(
      setTeamTargetDigitsInTx(env.tx, "secret_card_deduction", 1, 1, 2, "Hamza", {
        ceilingOverride: 100,
      }),
    ).rejects.toThrow("cannot be credited for its own");

    await expect(
      setTeamTargetDigitsInTx(env.tx, "secret_card_deduction", 1, 2, 5, "Hamza", {
        ceilingOverride: 100,
      }),
    ).rejects.toThrow("between 0 and 4");

    // Under per_team cap=10: 4 digits on Team 2 (8 HP) + 3 digits on Team 3 (6 HP) -> capped at 10 HP
    await setTeamTargetDigitsInTx(env.tx, "secret_card_deduction", 1, 2, 4, "Hamza", {
      ceilingOverride: 100,
    });
    const cappedRes = await setTeamTargetDigitsInTx(
      env.tx,
      "secret_card_deduction",
      1,
      3,
      3,
      "Hamza",
      { ceilingOverride: 100 },
    );
    expect(cappedRes.updatedRow.rawPoints).toBe(14);
    expect(cappedRes.updatedRow.computedPoints).toBe(10);
    expect(cappedRes.updatedRow.activityCapped).toBe(true);
    expect(cappedRes.updatedRow.points).toBe(10);
  });

  it("preserves legacy unassigned digits as 'Not specified', allows decrementing to 0, and blocks adding unassigned digits", async () => {
    const env = createFakeCounterEnv({
      initialMovements: [
        {
          id: 5,
          team_number: 2,
          points: 6,
          result: { count: 3, computedPoints: 6 },
        },
      ],
    });

    const snap = await loadCounterSnapshotFast(env.tx, "secret_card_deduction", {
      ceilingOverride: 100,
    });
    const row2 = snap.rows.find((r) => r.teamNumber === 2)!;
    expect(row2.legacyCount).toBe(3);
    expect(row2.totalDigits).toBe(3);
    expect(row2.points).toBe(6);

    // Can add targeted digits alongside legacy digits
    const added = await setTeamTargetDigitsInTx(
      env.tx,
      "secret_card_deduction",
      2,
      5,
      1,
      "Hamza",
      { ceilingOverride: 100 },
    );
    expect(added.updatedRow.legacyCount).toBe(3);
    expect(added.updatedRow.targets).toEqual({ 5: 1 });
    expect(added.updatedRow.totalDigits).toBe(4);
    expect(added.updatedRow.points).toBe(8);

    // Cannot increase unassigned digits beyond legacyCount
    await expect(
      setTeamTargetDigitsInTx(env.tx, "secret_card_deduction", 2, null, 4, "Hamza", {
        ceilingOverride: 100,
      }),
    ).rejects.toThrow("Select a target team");

    // Can decrement unassigned digits to 0 cleanly
    const decremented = await setTeamTargetDigitsInTx(
      env.tx,
      "secret_card_deduction",
      2,
      null,
      0,
      "Hamza",
      { ceilingOverride: 100 },
    );
    expect(decremented.updatedRow.legacyCount).toBe(0);
    expect(decremented.updatedRow.targets).toEqual({ 5: 1 });
    expect(decremented.updatedRow.points).toBe(2);

    // Once legacyCount is 0, targetTeam = null is rejected
    await expect(
      setTeamTargetDigitsInTx(env.tx, "secret_card_deduction", 2, null, 1, "Hamza", {
        ceilingOverride: 100,
      }),
    ).rejects.toThrow("Select a target team");

    const extracted = extractCounterTargetsAndLegacy(
      env.db.activity.params,
      2,
      null,
      { digits: 2 },
    );
    expect(extracted.legacyCount).toBe(2);
  });

  it("caps stored points at earned ceiling without losing targeted digit counts or rewriting identical movement points", async () => {
    const env = createFakeCounterEnv({
      initialMovements: [
        {
          id: 1,
          team_number: 1,
          activity_id: "find_the_word",
          points: 96,
          result: { computedPoints: 96 },
        },
      ],
    });

    // Team 1 has 96 earned elsewhere -> headroom is 4 HP. Finding 3 digits (6 HP) stores 4 HP.
    const first = await setTeamTargetDigitsInTx(
      env.tx,
      "secret_card_deduction",
      1,
      4,
      3,
      "Hamza",
      { ceilingOverride: 100 },
    );
    expect(first.updatedRow.targets).toEqual({ 4: 3 });
    expect(first.updatedRow.computedPoints).toBe(6);
    expect(first.updatedRow.points).toBe(4);
    expect(first.updatedRow.ceilingCapped).toBe(true);
    expect(first.updatedRow.earnedActivityHp).toBe(100);
    expect(env.db.movements).toHaveLength(2);

    // Adding another target team raises computedPoints to 10 HP, but stored points remain 4 HP:
    // activity_team_state updates cleanly WITHOUT churning point_movements.
    const second = await setTeamTargetDigitsInTx(
      env.tx,
      "secret_card_deduction",
      1,
      6,
      2,
      "Hamza",
      { ceilingOverride: 100 },
    );
    expect(second.updatedRow.targets).toEqual({ 4: 3, 6: 2 });
    expect(second.updatedRow.totalDigits).toBe(5);
    expect(second.updatedRow.computedPoints).toBe(10);
    expect(second.updatedRow.points).toBe(4);
    expect(env.db.movements).toHaveLength(2);
    expect(env.db.movements.filter((m) => m.status === "active")).toHaveLength(2);
  });

  it("maps NEGATIVE_TOTAL trigger refusal when reducing digits after points were spent", async () => {
    const env = createFakeCounterEnv({
      initialMovements: [
        {
          id: 1,
          team_number: 1,
          kind: "activity",
          points: 4,
          result: { digitsByTarget: { "2": 2 }, totalDigits: 2 },
        },
        {
          id: 2,
          team_number: 1,
          kind: "slot_purchase",
          activity_id: null,
          points: -4,
        },
      ],
      initialStates: [
        { team_number: 1, status: "scored", data: { targets: { "2": 2 } } },
      ],
    });

    const strictTx: TxClient = {
      async query(sql, params) {
        if (sql.includes("UPDATE point_movements")) {
          const pgErr = new Error("NEGATIVE_TOTAL: team 1 balance cannot become negative") as Error & {
            code: string;
          };
          pgErr.code = "23514";
          throw pgErr;
        }
        return env.tx.query(sql, params);
      },
    };

    await expect(
      setTeamTargetDigitsInTx(strictTx, "secret_card_deduction", 1, 2, 1, "Hamza", {
        ceilingOverride: 100,
      }).catch((err) => {
        throw mapPgError(err);
      }),
    ).rejects.toThrow(NEGATIVE_TOTAL_MESSAGE);
  });

  it("ignores DB activity status = 'finished' and allows live digit updates cleanly", async () => {
    vi.resetModules();
    const env = createFakeCounterEnv({
      status: "finished",
      initialMovements: [{ id: 1, team_number: 1, points: 4, result: { digitsByTarget: { "4": 2 } } }],
    });
    const broadcastMock = vi.fn().mockResolvedValue(undefined);

    vi.doMock("@/lib/db/pg", () => ({
      withPgQuery: async <T>(fn: (client: TxClient) => Promise<T>) => fn(env.tx),
      withPgTransaction: async <T>(fn: (client: TxClient) => Promise<T>) => fn(env.tx),
    }));
    vi.doMock("@/lib/activities/organizersCache", () => ({
      verifyOrganizerCached: async (o: string) => o.trim(),
    }));
    vi.doMock("@/lib/movements/ceilingConfig", () => ({
      getConfiguredEarnedCeiling: () => 100,
    }));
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
      broadcastRealtimeEvent: (...args: unknown[]) => broadcastMock(...args),
    }));

    const { setTeamTargetDigits } = await import("../counterService");

    const updated = await setTeamTargetDigits(
      "secret_card_deduction",
      1,
      4,
      3,
      "Hamza",
    );
    expect(updated.activityStatus).toBe("open");
    expect(updated.updatedRow.points).toBe(6);
    expect(updated.updatedRow.targets).toEqual({ 4: 3 });
    expect(
      env.queries.some((q) => q.sql.includes("INSERT INTO point_movements")),
    ).toBe(true);
    expect(broadcastMock).toHaveBeenCalledWith("activity_state_updated", {
      activityId: "secret_card_deduction",
      teamNumber: 1,
    });
    expect(broadcastMock).toHaveBeenCalledWith("ranking_updated", {
      activityId: "secret_card_deduction",
      teamNumber: 1,
    });

    vi.resetModules();
  });

  it("enforces tech-only access, validates bigint targetTeam & teamNumber, and echoes seq on POST counter-state", async () => {
    vi.resetModules();
    const mockRequireTech = vi.fn();
    const mockSetTargetDigits = vi.fn();

    vi.doMock("@/lib/auth/session", () => ({
      requireTechSession: () => mockRequireTech(),
    }));
    vi.doMock("@/lib/activities/counterService", () => ({
      setTeamTargetDigits: (...args: unknown[]) => mockSetTargetDigits(...args),
    }));

    const { POST } = await import(
      "@/app/api/tech/activities/[id]/counter-state/route"
    );

    mockRequireTech.mockResolvedValueOnce({
      ok: false,
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    });
    const unauthRes = await POST(
      new Request("http://localhost:3000/api/tech/activities/secret_card_deduction/counter-state", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizer: "Hamza", teamNumber: 1, targetTeam: 4, count: 2 }),
      }),
      { params: Promise.resolve({ id: "secret_card_deduction" }) },
    );
    expect(unauthRes.status).toBe(401);

    mockRequireTech.mockResolvedValueOnce({
      ok: false,
      response: NextResponse.json({ error: "Forbidden" }, { status: 403 }),
    });
    const teamRes = await POST(
      new Request("http://localhost:3000/api/tech/activities/secret_card_deduction/counter-state", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizer: "Hamza", teamNumber: 1, targetTeam: 4, count: 2 }),
      }),
      { params: Promise.resolve({ id: "secret_card_deduction" }) },
    );
    expect(teamRes.status).toBe(403);

    mockRequireTech.mockResolvedValueOnce({
      ok: true,
      session: { role: "tech", teamNumber: null },
    });
    mockSetTargetDigits.mockResolvedValueOnce({
      updatedRow: {
        teamNumber: 1,
        teamName: "Team Alpha",
        targets: { 4: 2 },
        legacyCount: 0,
        perTarget: [
          {
            targetTeam: 4,
            targetName: "Team Delta",
            digits: 2,
            rawPoints: 4,
            points: 4,
            capped: false,
          },
        ],
        totalDigits: 2,
        points: 4,
        computedPoints: 4,
        rawPoints: 4,
        activityCapped: false,
        ceilingCapped: false,
        ceilingReached: false,
        totalHp: 4,
        earnedActivityHp: 4,
      },
      activityStatus: "open",
      earnedCeiling: 100,
    });

    const okRes = await POST(
      new Request("http://localhost:3000/api/tech/activities/secret_card_deduction/counter-state", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizer: "Hamza",
          teamNumber: "1",
          targetTeam: "4",
          count: 2,
          seq: 11,
        }),
      }),
      { params: Promise.resolve({ id: "secret_card_deduction" }) },
    );
    expect(okRes.status).toBe(200);
    const json = (await okRes.json()) as { seq: number; updatedRow: { points: number } };
    expect(json.seq).toBe(11);
    expect(json.updatedRow.points).toBe(4);
    expect(mockSetTargetDigits).toHaveBeenCalledWith(
      "secret_card_deduction",
      1,
      4,
      2,
      "Hamza",
    );

    vi.resetModules();
  });

  it("renders CounterTable with per-target selection, legacy badge, ceiling banner note, single Alert icon, and mobile cards", async () => {
    vi.resetModules();
    vi.doMock("next/link", () => ({
      default: ({ children, href, ...props }: { children: React.ReactNode; href: string }) =>
        React.createElement("a", { href, ...props }, children),
    }));
    vi.doMock("@/components/tech/OrganizerContext", () => ({
      useOrganizer: () => ({ organizer: "Hamza", setOrganizer: vi.fn(), organizers: ["Hamza"] }),
    }));
    vi.doMock("@/lib/supabase/realtimeClient", () => ({
      useRealtimeChannel: () => ({ isConnected: true }),
    }));

    const { CounterTable } = await import("@/components/activity/CounterTable");

    const snapshot: CounterSnapshot = {
      activity: {
        id: "secret_card_deduction",
        name: "Secret Card Deduction",
        rule_type: "capped_counter",
        params: {
          points_per_unit: 2,
          unit_label: "correct digit",
          max_units: 4,
          cap_scope: "per_target",
          cap_points: 8,
          floor_points: 0,
        },
        min_points: 0,
        max_points: 16,
        status: "open",
        finished_at: null,
      },
      teams: [
        { number: 1, name: "Team Alpha" },
        { number: 2, name: "Team Bravo" },
        { number: 3, name: "Team Charlie" },
      ],
      earnedCeiling: 100,
      rows: [
        {
          teamNumber: 1,
          teamName: "Team Alpha",
          targets: { 2: 2 },
          legacyCount: 1,
          perTarget: [
            {
              targetTeam: 2,
              targetName: "Team Bravo",
              digits: 2,
              rawPoints: 4,
              points: 4,
              capped: false,
            },
          ],
          totalDigits: 3,
          points: 4,
          computedPoints: 6,
          rawPoints: 6,
          activityCapped: false,
          ceilingCapped: true,
          ceilingReached: true,
          totalHp: 94,
          earnedActivityHp: 100,
        },
        {
          teamNumber: 2,
          teamName: "Team Bravo",
          targets: {},
          legacyCount: 0,
          perTarget: [],
          totalDigits: 0,
          points: 0,
          computedPoints: 0,
          rawPoints: 0,
          activityCapped: false,
          ceilingCapped: false,
          ceilingReached: false,
          totalHp: 0,
          earnedActivityHp: 0,
        },
      ],
    };

    const html = renderToStaticMarkup(
      React.createElement(CounterTable, {
        initialSnapshot: snapshot,
        currencyShort: "HP",
      }),
    );

    expect(html).toContain(">Team<");
    expect(html).toContain(">Target team<");
    expect(html).toContain(">Correct digits<");
    expect(html).toContain(">Points<");
    expect(html).toContain(">Total HP<");
    expect(html).toContain("Not specified: 1 digit");
    expect(html).toContain("4 HP (capped, computed 6)");
    expect(html).toContain("Ceiling 100 reached");
    expect(html).toContain("A team cannot earn more than 100 HP from activities.");
    expect(html).toContain("Select target team");
    expect(html).toContain("hidden md:block");
    expect(html).toContain("md:hidden");

    // Alert info icon appears only once in the banner (no duplicate inline Info icon inside children)
    const infoIcons = html.match(/lucide-info/g) ?? [];
    expect(infoIcons).toHaveLength(1);

    // Row 2 has no target selected yet -> Counter buttons disabled, and Row 2's Select excludes Team 2
    expect(html).toContain("Increase Correct digits for 2 · Team Bravo");

    vi.resetModules();
  });

  it("ignores out-of-order seq responses per (team, target) and rolls back on API error", async () => {
    vi.resetModules();

    let currentSnapshot: CounterSnapshot = {
      activity: {
        id: "secret_card_deduction",
        name: "Secret Card Deduction",
        rule_type: "capped_counter",
        params: {
          points_per_unit: 2,
          unit_label: "correct digit",
          max_units: 4,
          cap_scope: "per_target",
          cap_points: 8,
          floor_points: 0,
        },
        min_points: 0,
        max_points: 8,
        status: "open",
        finished_at: null,
      },
      teams: [
        { number: 1, name: "Team Alpha" },
        { number: 2, name: "Team Bravo" },
      ],
      earnedCeiling: 100,
      rows: [
        {
          teamNumber: 1,
          teamName: "Team Alpha",
          targets: {},
          legacyCount: 0,
          perTarget: [],
          totalDigits: 0,
          points: 0,
          computedPoints: 0,
          rawPoints: 0,
          activityCapped: false,
          ceilingCapped: false,
          ceilingReached: false,
          totalHp: 0,
          earnedActivityHp: 0,
        },
        {
          teamNumber: 2,
          teamName: "Team Bravo",
          targets: {},
          legacyCount: 0,
          perTarget: [],
          totalDigits: 0,
          points: 0,
          computedPoints: 0,
          rawPoints: 0,
          activityCapped: false,
          ceilingCapped: false,
          ceilingReached: false,
          totalHp: 0,
          earnedActivityHp: 0,
        },
      ],
    };
    let selectedMap: Record<number, string> = { 1: "2" };
    let errorMsg: string | null = null;
    const refs: Array<{ current: unknown }> = [];

    const mockApiFetch = vi.fn();

    vi.doMock("react", async () => {
      const actual = await vi.importActual<typeof import("react")>("react");
      let stateCall = 0;
      let refCall = 0;
      const setSnapshot = (
        updater: CounterSnapshot | ((prev: CounterSnapshot) => CounterSnapshot),
      ) => {
        currentSnapshot =
          typeof updater === "function" ? updater(currentSnapshot) : updater;
      };
      const setSelected = (
        updater:
          | Record<number, string>
          | ((prev: Record<number, string>) => Record<number, string>),
      ) => {
        selectedMap =
          typeof updater === "function" ? updater(selectedMap) : updater;
      };
      const setErr = (val: string | null) => {
        errorMsg = val;
      };
      return {
        ...actual,
        default: {
          ...actual,
          useState: () => {
            const idx = stateCall++;
            if (idx % 6 === 0) return [currentSnapshot, setSnapshot];
            if (idx % 6 === 1) return [selectedMap, setSelected];
            if (idx % 6 === 2) return [new Set<string | number>(), vi.fn()];
            if (idx % 6 === 3) return [errorMsg, setErr];
            if (idx % 6 === 4) return [false, vi.fn()];
            return [false, vi.fn()];
          },
          useRef: (init: unknown) => {
            if (!refs[refCall]) refs[refCall] = { current: init };
            return refs[refCall++];
          },
          useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
          useMemo: <T>(fn: () => T) => fn(),
        },
        useState: () => {
          const idx = stateCall++;
          if (idx % 6 === 0) return [currentSnapshot, setSnapshot];
          if (idx % 6 === 1) return [selectedMap, setSelected];
          if (idx % 6 === 2) return [new Set<string | number>(), vi.fn()];
          if (idx % 6 === 3) return [errorMsg, setErr];
          if (idx % 6 === 4) return [false, vi.fn()];
          return [false, vi.fn()];
        },
        useRef: (init: unknown) => {
          if (!refs[refCall]) refs[refCall] = { current: init };
          return refs[refCall++];
        },
        useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
        useMemo: <T>(fn: () => T) => fn(),
      };
    });
    vi.doMock("next/link", () => ({
      default: ({ children }: { children: React.ReactNode }) => children,
    }));
    vi.doMock("@/components/tech/OrganizerContext", () => ({
      useOrganizer: () => ({ organizer: "Hamza", setOrganizer: vi.fn(), organizers: ["Hamza"] }),
    }));
    vi.doMock("@/lib/supabase/realtimeClient", () => ({
      useRealtimeChannel: () => ({ isConnected: true }),
    }));
    vi.doMock("@/lib/api/client", () => ({
      apiFetch: (...args: unknown[]) => mockApiFetch(...args),
      markLocalMutation: vi.fn(),
      shouldSkipRealtimeEcho: () => false,
    }));

    const { CounterTable } = await import("@/components/activity/CounterTable");

    let resolveReq1!: (v: unknown) => void;
    let resolveReq2!: (v: unknown) => void;
    mockApiFetch
      .mockImplementationOnce(
        () =>
          new Promise((r) => {
            resolveReq1 = r;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((r) => {
            resolveReq2 = r;
          }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ error: "Team balance cannot go negative." }),
          { status: 409, headers: { "Content-Type": "application/json" } },
        ),
      );

    function findCounterHandlers(node: unknown, out: Array<(n: number) => void> = []) {
      if (!node || typeof node !== "object") return out;
      const el = node as { props?: Record<string, unknown> };
      if (el.props) {
        if (
          typeof el.props.label === "string" &&
          el.props.label.startsWith("Correct digits for 1 · Team Alpha") &&
          typeof el.props.onChange === "function"
        ) {
          out.push(el.props.onChange as (n: number) => void);
        }
        if (Array.isArray(el.props.rows) && Array.isArray(el.props.columns)) {
          for (const c of el.props.columns as Array<{ cell?: (row: unknown) => unknown }>) {
            if (typeof c.cell === "function") {
              findCounterHandlers(c.cell(currentSnapshot.rows[0]), out);
            }
          }
        }
        if (el.props.children) {
          const ch = Array.isArray(el.props.children)
            ? el.props.children
            : [el.props.children];
          for (const child of ch) findCounterHandlers(child, out);
        }
      }
      return out;
    }

    const tree = CounterTable({
      initialSnapshot: currentSnapshot,
      currencyShort: "HP",
    });
    const handlers = findCounterHandlers(tree);
    expect(handlers.length).toBeGreaterThanOrEqual(1);

    // Fire seq 1 (value 1) then seq 2 (value 3) before seq 1 resolves
    handlers[0](1);
    handlers[0](3);

    // Resolve seq 2 first
    resolveReq2(
      new Response(
        JSON.stringify({
          seq: 2,
          updatedRow: {
            ...currentSnapshot.rows[0],
            targets: { 2: 3 },
            totalDigits: 3,
            points: 6,
            computedPoints: 6,
            totalHp: 6,
          },
          activityStatus: "open",
          earnedCeiling: 100,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
    expect(currentSnapshot.rows[0].totalDigits).toBe(3);

    // Resolving stale seq 1 must NOT overwrite seq 2's state
    resolveReq1(
      new Response(
        JSON.stringify({
          seq: 1,
          updatedRow: {
            ...currentSnapshot.rows[0],
            targets: { 2: 1 },
            totalDigits: 1,
            points: 2,
            computedPoints: 2,
            totalHp: 2,
          },
          activityStatus: "open",
          earnedCeiling: 100,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    await new Promise((r) => setTimeout(r, 10));
    expect(currentSnapshot.rows[0].totalDigits).toBe(3);

    // Failing request 3 rolls back to the last confirmed server state (3 digits) and sets error
    handlers[0](4);
    await new Promise((r) => setTimeout(r, 10));
    expect(currentSnapshot.rows[0].totalDigits).toBe(3);
    expect(errorMsg).toBe("Team balance cannot go negative.");

    vi.resetModules();
  });

  it("derives 10 possible targets, max 40 digits, and 80 HP max_points for Secret Card Deduction across 11 teams", async () => {
    vi.resetModules();
    vi.doUnmock("react");
    vi.doMock("next/link", () => ({
      default: ({ children, href, ...props }: { children: React.ReactNode; href: string }) =>
        React.createElement("a", { href, ...props }, children),
    }));
    vi.doMock("@/components/tech/OrganizerContext", () => ({
      useOrganizer: () => ({
        organizer: "organizer1",
        setOrganizer: vi.fn(),
        organizers: ["organizer1"],
      }),
    }));
    vi.doMock("@/lib/supabase/realtimeClient", () => ({
      useRealtimeChannel: () => ({ isConnected: true }),
    }));

    const { tx } = createFakeCounterEnv();
    const { loadCounterSnapshotFast: freshLoadCounterSnapshotFast } = await import(
      "@/lib/activities/counterState"
    );
    const snapshot = await freshLoadCounterSnapshotFast(
      tx,
      "secret_card_deduction",
      { ceilingOverride: 100 },
    );

    expect(snapshot.teams).toHaveLength(11);
    expect(snapshot.rows).toHaveLength(11);
    expect(snapshot.activity.max_points).toBe(80);

    const { renderToStaticMarkup } = await import("react-dom/server");
    const { CounterTable } = await import("@/components/activity/CounterTable");

    const html = renderToStaticMarkup(
      React.createElement(CounterTable, {
        initialSnapshot: snapshot,
        currencyShort: "HP",
        previewOnly: true,
      }),
    );

    expect(html).toContain("0–80 HP");
    expect(html).toContain("max 40 digits across 10 target teams");
    expect(html).toContain("11 · Team Kilo");
    expect(html).toContain("0/11 teams with &gt;= 1 digit");
  });
});
