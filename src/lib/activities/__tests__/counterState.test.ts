import { NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import type { TxClient } from "@/lib/movements/cancellations";
import { NEGATIVE_TOTAL_MESSAGE, mapPgError } from "@/lib/movements/errors";
import {
  loadCounterSnapshot,
  setTeamDigitCountInTx,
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
  capPoints?: number;
  initialMovements?: Array<Partial<FakeMovementRow>>;
}) {
  const db: FakeCounterDb = {
    activity: {
      id: "secret_card_deduction",
      name: "Secret Card Deduction",
      rule_type: "capped_counter",
      params: {
        points_per_unit: 4,
        unit_label: "chiffre correct",
        max_units: 4,
        cap_points: options?.capPoints ?? 16,
        floor_points: 0,
      },
      min_points: 0,
      max_points: options?.capPoints ?? 16,
      status: options?.status ?? "open",
      finished_at: options?.status === "finished" ? "2026-12-03T12:00:00Z" : null,
    },
    teams: [
      { number: 1, name: "Team Alpha" },
      { number: 2, name: "Team Beta" },
    ],
    movements: (options?.initialMovements ?? []).map((m, idx) => ({
      id: m.id ?? idx + 1,
      team_number: m.team_number ?? 1,
      kind: m.kind ?? "activity",
      points: m.points ?? 0,
      activity_id: m.activity_id ?? null,
      result: m.result ?? {},
      rule_snapshot: m.rule_snapshot ?? null,
      entered_by: m.entered_by ?? "Hamza",
      replaces_id: m.replaces_id ?? null,
      status: m.status ?? "active",
      cancelled_by: m.cancelled_by ?? null,
      cancelled_at: m.cancelled_at ?? null,
    })),
    states: [],
    nextId:
      (options?.initialMovements ?? []).reduce(
        (acc, m, idx) => Math.max(acc, m.id ?? idx + 1),
        0,
      ) + 1,
  };

  function runWithCommitCheck(
    fn: (tx: TxClient) => Promise<unknown>,
  ): Promise<unknown> {
    const movementsSnapshot = structuredClone(db.movements);
    const statesSnapshot = structuredClone(db.states);
    const nextIdSnapshot = db.nextId;

    const tx: TxClient = {
      async query<T>(rawText: string, values: unknown[] = []) {
        const text = rawText.trim();
        if (text.includes("FROM teams WHERE number = $1 FOR UPDATE")) {
          const found = db.teams.find((t) => t.number === values[0]);
          return { rows: (found ? [found] : []) as T[], rowCount: found ? 1 : 0 };
        }
        if (text.includes("FROM teams ORDER BY")) {
          return { rows: db.teams as T[], rowCount: db.teams.length };
        }
        if (text.includes("FROM activities")) {
          return {
            rows: (values[0] === db.activity.id ? [db.activity] : []) as T[],
            rowCount: values[0] === db.activity.id ? 1 : 0,
          };
        }
        if (
          text.includes("FROM point_movements") &&
          text.includes("team_number = $2") &&
          text.includes("status = 'active'")
        ) {
          const actId = values[0];
          const teamNum = values[1];
          const found = db.movements.find(
            (m) =>
              m.activity_id === actId &&
              m.team_number === teamNum &&
              m.kind === "activity" &&
              m.status === "active",
          );
          return { rows: (found ? [found] : []) as T[], rowCount: found ? 1 : 0 };
        }
        if (
          text.includes("FROM point_movements") &&
          text.includes("activity_id = $1 AND kind = 'activity' AND status = 'active'")
        ) {
          const actId = values[0];
          const list = db.movements.filter(
            (m) =>
              m.activity_id === actId &&
              m.kind === "activity" &&
              m.status === "active",
          );
          return { rows: list as T[], rowCount: list.length };
        }
        if (text.startsWith("UPDATE point_movements")) {
          const [id, org] = values as [number, string];
          const target = db.movements.find(
            (m) => m.id === id && m.status === "active",
          );
          if (target) {
            target.status = "cancelled";
            target.cancelled_by = org;
            target.cancelled_at = "2026-12-03T12:05:00Z";
          }
          return { rows: [] as T[], rowCount: target ? 1 : 0 };
        }
        if (text.startsWith("INSERT INTO point_movements")) {
          const teamNum = values[0] as number;
          const points = values[1] as number;
          const actId = values[2] as string;
          const result = JSON.parse(values[3] as string) as Record<string, unknown>;
          const ruleSnapshot = JSON.parse(values[4] as string) as Record<string, unknown>;
          const enteredBy = values[5] as string;
          const replacesId = (values[6] as number | undefined) ?? null;

          // Enforce uq_pm_one_per_activity
          const dup = db.movements.find(
            (m) =>
              m.activity_id === actId &&
              m.team_number === teamNum &&
              m.kind === "activity" &&
              m.status === "active",
          );
          if (dup) {
            throw {
              code: "23505",
              constraint: "uq_pm_one_per_activity",
              message: "duplicate uq_pm_one_per_activity",
            };
          }

          const newRow: FakeMovementRow = {
            id: db.nextId++,
            team_number: teamNum,
            kind: "activity",
            points,
            activity_id: actId,
            result,
            rule_snapshot: ruleSnapshot,
            entered_by: enteredBy,
            replaces_id: replacesId,
            status: "active",
            cancelled_by: null,
            cancelled_at: null,
          };
          db.movements.push(newRow);
          return { rows: [{ id: newRow.id } as T], rowCount: 1 };
        }
        if (text.startsWith("INSERT INTO activity_team_state")) {
          const teamNum = values[1] as number;
          const isZero = values.length === 2;
          const status = isZero ? "none" : "scored";
          const data = isZero
            ? { count: 0 }
            : (JSON.parse(values[2] as string) as unknown);
          const idx = db.states.findIndex((s) => s.team_number === teamNum);
          if (idx >= 0) db.states[idx] = { team_number: teamNum, status, data };
          else db.states.push({ team_number: teamNum, status, data });
          return { rows: [] as T[], rowCount: 1 };
        }
        if (text.includes("FROM team_totals WHERE team_number = $1")) {
          const teamNum = values[0] as number;
          const total = db.movements
            .filter((m) => m.team_number === teamNum && m.status === "active")
            .reduce((s, m) => s + m.points, 0);
          return { rows: [{ total } as T], rowCount: 1 };
        }
        if (text.includes("FROM team_totals")) {
          const rows = db.teams.map((t) => ({
            team_number: t.number,
            total: db.movements
              .filter((m) => m.team_number === t.number && m.status === "active")
              .reduce((s, m) => s + m.points, 0),
          }));
          return { rows: rows as T[], rowCount: rows.length };
        }
        throw new Error(`Unexpected SQL in test: ${text}`);
      },
    };

    return fn(tx)
      .then((res) => {
        // Simulate deferred trg_pm_non_negative on COMMIT
        for (const t of db.teams) {
          const total = db.movements
            .filter((m) => m.team_number === t.number && m.status === "active")
            .reduce((s, m) => s + m.points, 0);
          if (total < 0) {
            throw {
              code: "23514",
              constraint: "trg_pm_non_negative",
              message: `Total negatif interdit pour l'equipe ${t.number} (total = ${total})`,
            };
          }
        }
        return res;
      })
      .catch((err) => {
        db.movements = movementsSnapshot;
        db.states = statesSnapshot;
        db.nextId = nextIdSnapshot;
        if (err && typeof err === "object" && !("code" in err)) {
          throw err;
        }
        throw mapPgError(err);
      });
  }

  return {
    db,
    setCount: (teamNum: number, count: number, org = "Hamza") =>
      runWithCommitCheck((tx) =>
        setTeamDigitCountInTx(tx, "secret_card_deduction", teamNum, count, org),
      ),
    load: () => runWithCommitCheck((tx) => loadCounterSnapshot(tx, "secret_card_deduction")),
  };
}

describe("Live Secret Card Deduction (capped_counter)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("handles 0 -> 2 -> 3 -> 0 transitions cleanly with replaces_id chaining and no unique constraint violations", async () => {
    const env = createFakeCounterEnv();

    // 0 -> 2 creates 1 active movement (+8 HP, result { digits: 2 })
    const res1 = (await env.setCount(1, 2, "Hamza")) as Awaited<
      ReturnType<typeof setTeamDigitCountInTx>
    >;
    expect(res1.updatedRow).toMatchObject({
      teamNumber: 1,
      count: 2,
      points: 8,
      totalHp: 8,
    });
    expect(env.db.movements).toHaveLength(1);
    expect(env.db.movements[0]).toMatchObject({
      id: 1,
      kind: "activity",
      points: 8,
      status: "active",
      replaces_id: null,
      result: expect.objectContaining({ digits: 2 }),
      rule_snapshot: expect.objectContaining({ rule_type: "capped_counter" }),
    });

    // Same count (2 -> 2) is a no-op
    const resSame = (await env.setCount(1, 2, "Hamza")) as Awaited<
      ReturnType<typeof setTeamDigitCountInTx>
    >;
    expect(resSame.updatedRow.points).toBe(8);
    expect(env.db.movements).toHaveLength(1);

    // 2 -> 3 cancels id=1 and inserts id=2 with replaces_id=1 (+12 HP)
    const res2 = (await env.setCount(1, 3, "Sonia")) as Awaited<
      ReturnType<typeof setTeamDigitCountInTx>
    >;
    expect(res2.updatedRow).toMatchObject({
      teamNumber: 1,
      count: 3,
      points: 12,
      totalHp: 12,
    });
    expect(env.db.movements).toHaveLength(2);
    expect(env.db.movements[0]).toMatchObject({
      id: 1,
      status: "cancelled",
      cancelled_by: "Sonia",
    });
    expect(env.db.movements[1]).toMatchObject({
      id: 2,
      status: "active",
      points: 12,
      replaces_id: 1,
      result: expect.objectContaining({ digits: 3 }),
    });
    expect(
      env.db.movements.filter((m) => m.team_number === 1 && m.status === "active"),
    ).toHaveLength(1);

    // 3 -> 0 cancels id=2 without inserting a new row
    const res3 = (await env.setCount(1, 0, "Hamza")) as Awaited<
      ReturnType<typeof setTeamDigitCountInTx>
    >;
    expect(res3.updatedRow).toMatchObject({
      teamNumber: 1,
      count: 0,
      points: 0,
      totalHp: 0,
    });
    expect(env.db.movements).toHaveLength(2);
    expect(
      env.db.movements.filter((m) => m.status === "active"),
    ).toHaveLength(0);

    // 0 -> 0 is a no-op
    const resZeroSame = (await env.setCount(1, 0, "Hamza")) as Awaited<
      ReturnType<typeof setTeamDigitCountInTx>
    >;
    expect(resZeroSame.updatedRow.points).toBe(0);
    expect(env.db.movements).toHaveLength(2);
  });

  it("enforces cap_points, rejects count > max_units, and reads active movement consistently with /tech/corrections", async () => {
    // cap_points = 10 while 4 * 4 = 16
    const env = createFakeCounterEnv({ capPoints: 10 });

    const cappedRes = (await env.setCount(1, 3, "Hamza")) as Awaited<
      ReturnType<typeof setTeamDigitCountInTx>
    >;
    expect(cappedRes.updatedRow).toMatchObject({
      count: 3,
      points: 10,
      rawPoints: 12,
      capped: true,
    });

    await expect(env.setCount(1, 5, "Hamza")).rejects.toMatchObject({
      code: "VALIDATION",
      status: 400,
    });

    // Simulate a manual /tech/corrections replacement changing points from 10 to 8
    env.db.movements[0].status = "cancelled";
    env.db.movements.push({
      id: env.db.nextId++,
      team_number: 1,
      kind: "activity",
      points: 8,
      activity_id: "secret_card_deduction",
      result: { digits: 3 },
      rule_snapshot: null,
      entered_by: "CorrectionAdmin",
      replaces_id: 1,
      status: "active",
      cancelled_by: null,
      cancelled_at: null,
    });

    const snap = (await env.load()) as Awaited<ReturnType<typeof loadCounterSnapshot>>;
    expect(snap.rows[0]).toMatchObject({
      teamNumber: 1,
      count: 2,
      points: 8,
      totalHp: 8,
    });
  });

  it("rejects changes that would make team total negative and preserves previous DB state", async () => {
    const env = createFakeCounterEnv({
      initialMovements: [
        {
          id: 1,
          team_number: 1,
          kind: "activity",
          points: 12,
          activity_id: "secret_card_deduction",
          result: { digits: 3 },
          status: "active",
        },
        {
          id: 2,
          team_number: 1,
          kind: "slot_purchase",
          points: -10,
          status: "active",
        },
      ],
    });

    await expect(env.setCount(1, 1, "Hamza")).rejects.toMatchObject({
      code: "NEGATIVE_TOTAL",
      status: 409,
      message: NEGATIVE_TOTAL_MESSAGE,
    });

    // Previous active movement (+12) untouched after rollback
    const activeSecret = env.db.movements.find(
      (m) => m.activity_id === "secret_card_deduction" && m.status === "active",
    );
    expect(activeSecret?.points).toBe(12);
  });

  it("refuses digit mutations when activity is finished and never creates duplicate movements when closing", async () => {
    const finishedEnv = createFakeCounterEnv({ status: "finished" });
    await expect(finishedEnv.setCount(1, 2, "Hamza")).rejects.toMatchObject({
      code: "ACTIVITY_FINISHED",
      status: 409,
    });

    // Verify closeCounterActivity does NOT invoke createActivityMovements
    const querySpy = vi.fn(async (sql: string) => {
      if (sql.includes("FROM organizers")) {
        return { rows: [{ name: "Hamza" }], rowCount: 1 };
      }
      if (sql.includes("WITH act AS")) {
        return {
          rows: [
            {
              activity: {
                id: "secret_card_deduction",
                name: "Secret Card Deduction",
                rule_type: "capped_counter",
                params: {
                  points_per_unit: 4,
                  unit_label: "digit",
                  max_units: 4,
                  cap_points: 16,
                  floor_points: 0,
                },
                min_points: 0,
                max_points: 16,
                status: "open",
                finished_at: null,
              },
              teams: [{ number: 1, name: "Team Alpha" }],
              movements: [{ id: 1, team_number: 1, points: 8, result: { digits: 2 } }],
              totals: [{ team_number: 1, total: 8 }],
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.startsWith("UPDATE activities")) {
        return {
          rows: [
            {
              id: "secret_card_deduction",
              status: "finished",
              finished_at: "2026-12-03T16:00:00Z",
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });

    vi.doMock("@/lib/db/pg", () => ({
      withPgQuery: async (fn: (db: TxClient) => Promise<unknown>) =>
        fn({ query: querySpy } as unknown as TxClient),
      withPgTransaction: async (fn: (tx: TxClient) => Promise<unknown>) =>
        fn({ query: querySpy } as unknown as TxClient),
    }));
    vi.doMock("@/lib/supabase/realtime", () => ({
      broadcastRealtimeEvent: vi.fn(),
    }));

    const { closeCounterActivity } = await import("../counterService");
    const closed = await closeCounterActivity("secret_card_deduction", "Hamza");
    expect(closed.recordedCount).toBe(1);
    expect(
      querySpy.mock.calls.some(([sql]) =>
        String(sql).includes("INSERT INTO point_movements"),
      ),
    ).toBe(false);
    vi.resetModules();
  });

  it("enforces tech-only access and bigint teamNumber validation on POST counter-state", async () => {
    vi.resetModules();
    const mockRequireTech = vi.fn();
    const mockSetCount = vi.fn();

    vi.doMock("@/lib/auth/session", () => ({
      requireTechSession: () => mockRequireTech(),
    }));
    vi.doMock("@/lib/activities/counterService", () => ({
      setTeamDigitCount: (...args: unknown[]) => mockSetCount(...args),
    }));

    const { POST } = await import(
      "@/app/api/tech/activities/[id]/counter-state/route"
    );

    // Unauthenticated -> 401
    mockRequireTech.mockResolvedValueOnce({
      ok: false,
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    });
    const unauthRes = await POST(
      new Request("http://localhost:3000/api/tech/activities/secret_card_deduction/counter-state", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizer: "Hamza", teamNumber: 1, count: 2 }),
      }),
      { params: Promise.resolve({ id: "secret_card_deduction" }) },
    );
    expect(unauthRes.status).toBe(401);

    // Team role -> 403
    mockRequireTech.mockResolvedValueOnce({
      ok: false,
      response: NextResponse.json({ error: "Forbidden" }, { status: 403 }),
    });
    const teamRes = await POST(
      new Request("http://localhost:3000/api/tech/activities/secret_card_deduction/counter-state", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizer: "Hamza", teamNumber: 1, count: 2 }),
      }),
      { params: Promise.resolve({ id: "secret_card_deduction" }) },
    );
    expect(teamRes.status).toBe(403);

    // Tech session accepts string bigint teamNumber and echoes seq
    mockRequireTech.mockResolvedValueOnce({
      ok: true,
      session: { role: "tech", teamNumber: null },
    });
    mockSetCount.mockResolvedValueOnce({
      updatedRow: {
        teamNumber: 1,
        teamName: "Team Alpha",
        count: 2,
        points: 8,
        rawPoints: 8,
        capped: false,
        totalHp: 8,
      },
      activityStatus: "open",
      count: 2,
      teamNumber: 1,
    });

    const okRes = await POST(
      new Request("http://localhost:3000/api/tech/activities/secret_card_deduction/counter-state", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizer: "Hamza",
          teamNumber: "1",
          count: 2,
          seq: 7,
        }),
      }),
      { params: Promise.resolve({ id: "secret_card_deduction" }) },
    );
    expect(okRes.status).toBe(200);
    const json = (await okRes.json()) as { seq: number; updatedRow: { points: number } };
    expect(json.seq).toBe(7);
    expect(json.updatedRow.points).toBe(8);
    expect(mockSetCount).toHaveBeenCalledWith(
      "secret_card_deduction",
      1,
      2,
      "Hamza",
    );

    vi.resetModules();
  });
});
