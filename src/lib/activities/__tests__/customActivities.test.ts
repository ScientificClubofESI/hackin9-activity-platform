import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CounterTable } from "@/components/activity/CounterTable";
import { PodiumRanking } from "@/components/activity/PodiumRanking";
import { ActivitiesHubView } from "@/components/tech/ActivitiesHubView";
import type { CounterSnapshot } from "@/lib/activities/counterState";
import { setTeamTargetDigitsInTx } from "@/lib/activities/counterState";
import {
  createCustomActivityInTx,
  deleteCustomActivityInTx,
  updateCustomActivityInTx,
} from "@/lib/activities/customService";
import {
  buildCustomActivityDefinition,
  isActivityScreenReady,
  normalizeActivityNameCompareKey,
  validateActionLabel,
  validateActivityName,
} from "@/lib/activities/customValidation";
import { applyOptimisticSimpleCounterChange } from "@/lib/activities/optimistic";
import { setTeamPitchStateInTx } from "@/lib/activities/rankingState";
import { cappedCounterParamsSchema, rankingParamsSchema } from "@/lib/config/schema";
import { buildTeamHistoryViewModel } from "@/lib/team/historyPresenter";
import type { TxClient } from "@/lib/movements/cancellations";
import { toSafeInt } from "@/lib/validation/ids";

vi.mock("server-only", () => ({}));
vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    ...props
  }: {
    children: React.ReactNode;
    href: string;
    [key: string]: unknown;
  }) => React.createElement("a", { href, ...props }, children),
}));
vi.mock("@/components/tech/OrganizerContext", () => ({
  useOrganizer: () => ({ organizer: "Hamza", setOrganizer: vi.fn() }),
}));
vi.mock("@/lib/supabase/realtimeClient", () => ({
  useRealtimeChannel: () => ({ state: "live" as const }),
}));

interface FakeCustomEnv {
  activities: Array<{
    id: string;
    name: string;
    sort_order: number;
    rule_type: "ranking" | "capped_counter" | "member_validation" | "letters_words_counter";
    input_mode: string;
    params: Record<string, unknown>;
    min_points: number;
    max_points: number;
    status: "open" | "finished";
  }>;
  teams: Array<{ number: number; name: string }>;
  movements: Array<{
    id: number;
    team_number: number;
    kind: "activity" | "manual";
    points: number;
    activity_id: string | null;
    result: Record<string, unknown>;
    rule_snapshot: Record<string, unknown>;
    entered_by: string;
    cancelled_by: string | null;
    cancelled_at: string | null;
    replaces_id: number | null;
    status: "active" | "cancelled";
  }>;
  states: Array<{
    activity_id: string;
    team_number: number;
    status: string | null;
    place: number | null;
    data: Record<string, unknown>;
  }>;
  checkins: Array<{ activity_id: string }>;
  queries: Array<{ sql: string; params: unknown[] }>;
  tx: TxClient;
}

function createFakeCustomEnv(): FakeCustomEnv {
  const activities: FakeCustomEnv["activities"] = [
    {
      id: "shark_tank_pitch",
      name: "Shark Tank Pitch",
      sort_order: 3,
      rule_type: "ranking",
      input_mode: "ranking_podium",
      params: {
        podium_points: [34, 24, 14],
        participation_points: 4,
        participation_default: "absent",
        absence_points: 0,
      },
      min_points: 0,
      max_points: 34,
      status: "open",
    },
    {
      id: "secret_card_deduction",
      name: "Secret Card Deduction",
      sort_order: 5,
      rule_type: "capped_counter",
      input_mode: "counter",
      params: {
        points_per_unit: 2,
        unit_label: "correct digit",
        max_units: 4,
        cap_scope: "per_target",
        cap_points: 8,
        floor_points: 0,
      },
      min_points: 0,
      max_points: 80,
      status: "open",
    },
  ];
  const teams = [
    { number: 1, name: "Team Alpha" },
    { number: 2, name: "Team Beta" },
  ];
  const movements: FakeCustomEnv["movements"] = [];
  const states: FakeCustomEnv["states"] = [];
  const checkins: FakeCustomEnv["checkins"] = [];
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  let nextMovId = 1;

  const totalFor = (teamNum: number) =>
    movements
      .filter((m) => m.team_number === teamNum && m.status === "active")
      .reduce((sum, m) => sum + m.points, 0);

  const earnedFor = (teamNum: number, excludeId: number | null = null) =>
    movements
      .filter(
        (m) =>
          m.team_number === teamNum &&
          m.kind === "activity" &&
          m.status === "active" &&
          m.points > 0 &&
          (excludeId === null || m.id !== excludeId),
      )
      .reduce((sum, m) => sum + m.points, 0);

  const tx: TxClient = {
    async query<T>(raw: string, values: unknown[] = []) {
      const s = raw.replace(/\s+/g, " ").trim();
      queries.push({ sql: s, params: values });

      if (s.includes("pg_advisory_xact_lock")) {
        return { rows: [{ pg_advisory_xact_lock: "" }] as T[], rowCount: 1 };
      }
      if (
        s.startsWith("SELECT id, name, sort_order FROM activities") ||
        s.startsWith("SELECT id, name, sort_order, rule_type, input_mode, params, min_points, max_points FROM activities")
      ) {
        return {
          rows: [...activities].sort((a, b) => a.sort_order - b.sort_order) as T[],
          rowCount: activities.length,
        };
      }
      if (s.startsWith("SELECT") && s.includes("FROM activities WHERE id = $1")) {
        const hit = activities.find((a) => a.id === values[0]);
        return { rows: (hit ? [hit] : []) as T[], rowCount: hit ? 1 : 0 };
      }
      if (s.startsWith("INSERT INTO activities")) {
        const row = {
          id: String(values[0]),
          name: String(values[1]),
          sort_order: Number(values[2]),
          rule_type: values[3] as FakeCustomEnv["activities"][number]["rule_type"],
          input_mode: String(values[4]),
          params: JSON.parse(String(values[5])) as Record<string, unknown>,
          min_points: Number(values[6]),
          max_points: Number(values[7]),
          status: "open" as const,
        };
        activities.push(row);
        return { rows: [row] as T[], rowCount: 1 };
      }
      if (s.startsWith("UPDATE activities SET name = $2")) {
        const hit = activities.find((a) => a.id === values[0]);
        if (!hit) return { rows: [] as T[], rowCount: 0 };
        hit.name = String(values[1]);
        hit.params = JSON.parse(String(values[2])) as Record<string, unknown>;
        hit.min_points = Number(values[3]);
        hit.max_points = Number(values[4]);
        return { rows: [hit] as T[], rowCount: 1 };
      }
      if (s.includes("AS has_mov") && s.includes("AS has_state")) {
        const actId = String(values[0]);
        return {
          rows: [
            {
              has_mov: movements.some((m) => m.activity_id === actId),
              has_state: states.some((st) => st.activity_id === actId),
              has_checkin: checkins.some((c) => c.activity_id === actId),
            },
          ] as T[],
          rowCount: 1,
        };
      }
      if (s.startsWith("DELETE FROM activities WHERE id = $1")) {
        const idx = activities.findIndex((a) => a.id === values[0]);
        if (idx >= 0) activities.splice(idx, 1);
        return { rows: [] as T[], rowCount: idx >= 0 ? 1 : 0 };
      }
      if (s.includes("FROM teams WHERE number = $1")) {
        const team = teams.find((t) => t.number === Number(values[0]));
        return { rows: (team ? [team] : []) as T[], rowCount: team ? 1 : 0 };
      }
      if (s.includes("FROM teams ORDER BY number ASC")) {
        return { rows: teams as T[], rowCount: teams.length };
      }
      if (s.includes("FROM activity_team_state WHERE activity_id = $1 AND place = $2")) {
        const hit = states.find(
          (st) =>
            st.activity_id === values[0] &&
            st.place === Number(values[1]) &&
            st.team_number !== Number(values[2]),
        );
        return { rows: (hit ? [hit] : []) as T[], rowCount: hit ? 1 : 0 };
      }
      if (s.includes("FROM activity_team_state WHERE activity_id = $1 AND team_number = $2")) {
        const hit = states.find(
          (st) =>
            st.activity_id === values[0] &&
            st.team_number === Number(values[1]),
        );
        return { rows: (hit ? [hit] : []) as T[], rowCount: hit ? 1 : 0 };
      }
      if (s.startsWith("INSERT INTO activity_team_state")) {
        const actId = String(values[0]);
        const teamNum = Number(values[1]);
        const idx = states.findIndex(
          (st) => st.activity_id === actId && st.team_number === teamNum,
        );
        const nextRow =
          values.length === 5
            ? {
                activity_id: actId,
                team_number: teamNum,
                status: (values[2] as string | null) ?? null,
                place: values[3] == null ? null : Number(values[3]),
                data: JSON.parse(String(values[4])) as Record<string, unknown>,
              }
            : {
                activity_id: actId,
                team_number: teamNum,
                status: (values[2] as string | null) ?? null,
                place: null,
                data: JSON.parse(String(values[3])) as Record<string, unknown>,
              };
        if (idx >= 0) states[idx] = nextRow;
        else states.push(nextRow);
        return { rows: [] as T[], rowCount: 1 };
      }
      if (s.includes("COALESCE(SUM(points), 0)::integer AS earned FROM point_movements")) {
        const teamNum = Number(values[0]);
        const excludeId = values[1] == null ? null : Number(values[1]);
        return {
          rows: [{ earned: earnedFor(teamNum, excludeId) }] as T[],
          rowCount: 1,
        };
      }
      if (s.includes("FROM point_movements WHERE activity_id = $1 AND team_number = $2")) {
        const hit = movements.find(
          (m) =>
            m.activity_id === values[0] &&
            m.team_number === Number(values[1]) &&
            m.kind === "activity" &&
            m.status === "active",
        );
        return { rows: (hit ? [hit] : []) as T[], rowCount: hit ? 1 : 0 };
      }
      if (s.startsWith("UPDATE point_movements SET status = 'cancelled'")) {
        const target = movements.find(
          (m) => m.id === Number(values[0]) && m.status === "active",
        );
        if (target) {
          target.status = "cancelled";
          target.cancelled_by = String(values[1]);
          target.cancelled_at = "2026-12-06T12:10:00Z";
        }
        return { rows: [] as T[], rowCount: target ? 1 : 0 };
      }
      if (s.startsWith("INSERT INTO point_movements")) {
        const inserted = {
          id: nextMovId++,
          team_number: Number(values[0]),
          kind: "activity" as const,
          points: Number(values[1]),
          activity_id: String(values[2]),
          result: JSON.parse(String(values[3])) as Record<string, unknown>,
          rule_snapshot: JSON.parse(String(values[4])) as Record<string, unknown>,
          entered_by: String(values[5]),
          cancelled_by: null,
          cancelled_at: null,
          replaces_id: values.length >= 7 ? Number(values[6]) : null,
          status: "active" as const,
        };
        movements.push(inserted);
        return { rows: [{ id: inserted.id }] as T[], rowCount: 1 };
      }
      if (s.includes("FROM team_totals WHERE team_number = $1")) {
        return {
          rows: [{ total: totalFor(Number(values[0])) }] as T[],
          rowCount: 1,
        };
      }
      if (s.includes("COALESCE(SUM(points), 0)::integer AS earned")) {
        return {
          rows: [{ earned: earnedFor(Number(values[0])) }] as T[],
          rowCount: 1,
        };
      }
      throw new Error(`Unexpected SQL in customActivities test: ${s}`);
    },
  };

  return { activities, teams, movements, states, checkins, queries, tx };
}

describe("custom activities validation, CRUD, live scoring, and UI", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("validates Unicode/Arabic names, disallowed symbols, lengths, and accent/case-insensitive compare keys", () => {
    expect(validateActivityName("A")).toEqual({
      ok: false,
      error: expect.stringContaining("2 and 40"),
    });
    expect(validateActivityName("A".repeat(41))).toEqual({
      ok: false,
      error: expect.stringContaining("2 and 40"),
    });
    expect(validateActivityName("Quiz @ Stage")).toEqual({
      ok: false,
      error: expect.stringContaining("only"),
    });

    const arabic = validateActivityName("  تحدي البرمجة 1 - Alpha_2! & Co.  ");
    expect(arabic).toEqual({
      ok: true,
      normalized: "تحدي البرمجة 1 - Alpha_2! & Co.",
    });

    expect(normalizeActivityNameCompareKey("  Café Quiz  ")).toBe("cafe quiz");
    expect(normalizeActivityNameCompareKey("cafe   quiz")).toBe("cafe quiz");
    expect(normalizeActivityNameCompareKey("SHARK TANK PITCH")).toBe(
      "shark tank pitch",
    );

    expect(validateActionLabel(undefined)).toEqual({
      ok: true,
      normalized: "Participated",
    });
    expect(validateActionLabel("X").ok).toBe(false);
    expect(validateActionLabel("Solved")).toEqual({
      ok: true,
      normalized: "Solved",
    });
  });

  it("generates custom_* IDs, validates params against existing rule schemas, computes shared bounds, and prevents duplicates under lock", async () => {
    const env = createFakeCustomEnv();

    // Case + accent-insensitive collision with config activity
    await expect(
      createCustomActivityInTx(env.tx, {
        name: "Shárk Tank Pitch",
        spec: {
          kind: "ranking",
          place1: 20,
          place2: 15,
          place3: 10,
          others: 5,
          actionLabel: "Participated",
        },
        organizerName: "Hamza",
      }),
    ).rejects.toMatchObject({ status: 409 });

    // Non-descending order (2nd > 1st) is warned in UI only, NOT blocked on server
    const createdRanking = await createCustomActivityInTx(env.tx, {
      name: "مسابقة الروبوت",
      spec: {
        kind: "ranking",
        place1: 20,
        place2: 25,
        place3: 10,
        others: 5,
        actionLabel: "Participated",
      },
      organizerName: "Hamza",
    });
    expect(env.queries.some((q) => q.sql.includes("pg_advisory_xact_lock"))).toBe(
      true,
    );
    expect(createdRanking.id).toMatch(/^custom_[0-9a-f]{12}$/);
    expect(createdRanking.sort_order).toBe(6);
    expect(createdRanking.rule_type).toBe("ranking");
    expect(createdRanking.input_mode).toBe("ranking_podium");
    expect(createdRanking.min_points).toBe(0);
    expect(createdRanking.max_points).toBe(25);
    expect(rankingParamsSchema.safeParse(createdRanking.params).success).toBe(
      true,
    );
    expect(createdRanking.params).toMatchObject({
      podium_points: [20, 25, 10],
      participation_points: 5,
      participation_default: "absent",
      absence_points: 0,
      action_label: "Participated",
      custom: true,
      created_by: "Hamza",
    });

    // Duplicate against existing custom activity fails
    await expect(
      createCustomActivityInTx(env.tx, {
        name: "مسابقة   الروبوت",
        spec: { kind: "simple", pointsPerSuccess: 5, maxSuccesses: 1 },
        organizerName: "Hamza",
      }),
    ).rejects.toMatchObject({ status: 409 });

    const createdSimple = await createCustomActivityInTx(env.tx, {
      name: "Bonus Check",
      spec: { kind: "simple", pointsPerSuccess: 4, maxSuccesses: 3 },
      organizerName: "Hamza",
    });
    expect(createdSimple.id).toMatch(/^custom_[0-9a-f]{12}$/);
    expect(createdSimple.sort_order).toBe(7);
    expect(createdSimple.rule_type).toBe("capped_counter");
    expect(createdSimple.input_mode).toBe("counter");
    expect(createdSimple.min_points).toBe(0);
    expect(createdSimple.max_points).toBe(12);
    expect(
      cappedCounterParamsSchema.safeParse(createdSimple.params).success,
    ).toBe(true);
    expect(createdSimple.params).toMatchObject({
      points_per_unit: 4,
      max_units: 3,
      cap_scope: "per_team",
      cap_points: 12,
      targeted: false,
      custom: true,
    });
  });

  it("refuses edit/delete on config activities, handles hide/unhide, refuses delete once movements (even cancelled) exist, and leaves past snapshots untouched on edit", async () => {
    const env = createFakeCustomEnv();
    const custom = await createCustomActivityInTx(env.tx, {
      name: "Mini Challenge",
      spec: { kind: "simple", pointsPerSuccess: 5, maxSuccesses: 1 },
      organizerName: "Hamza",
    });

    await expect(
      updateCustomActivityInTx(env.tx, "shark_tank_pitch", {
        name: "Hacked",
        organizerName: "Hamza",
      }),
    ).rejects.toMatchObject({ status: 403 });

    await expect(
      deleteCustomActivityInTx(env.tx, "shark_tank_pitch"),
    ).rejects.toMatchObject({ status: 403 });

    // Score Team 1 (+5 HP), then edit scale to 10 HP -> old movement keeps 5 HP and old snapshot!
    await setTeamTargetDigitsInTx(env.tx, custom.id, 1, null, 1, "Hamza", {
      ceilingOverride: 100,
    });
    expect(env.movements[0].points).toBe(5);
    const updated = await updateCustomActivityInTx(env.tx, custom.id, {
      name: "Mini Challenge v2",
      spec: { kind: "simple", pointsPerSuccess: 10, maxSuccesses: 2 },
      organizerName: "Hamza",
    });
    expect(updated.name).toBe("Mini Challenge v2");
    expect(updated.max_points).toBe(20);
    expect(env.movements[0].points).toBe(5);
    expect(env.movements[0].rule_snapshot).toMatchObject({
      params: expect.objectContaining({ points_per_unit: 5 }),
    });

    // Future score for Team 2 uses the updated 10 HP scale (2 * 10 = 20 HP)
    const team2Res = await setTeamTargetDigitsInTx(
      env.tx,
      custom.id,
      2,
      null,
      2,
      "Hamza",
      { ceilingOverride: 100 },
    );
    expect(team2Res.updatedRow.points).toBe(20);

    // Cancel Team 1 back to 0 -> cancelled movement still blocks DELETE
    await setTeamTargetDigitsInTx(env.tx, custom.id, 1, null, 0, "Hamza", {
      ceilingOverride: 100,
    });
    env.movements.length = env.movements.filter((m) => m.team_number === 1).length; // keep Team 1 cancelled movement only
    env.states.length = 0; // even without active state rows, cancelled movement blocks DELETE!
    await expect(
      deleteCustomActivityInTx(env.tx, custom.id),
    ).rejects.toThrow("This activity already has recorded points. Hide it instead.");

    // Hide & Unhide toggle
    const hidden = await updateCustomActivityInTx(env.tx, custom.id, {
      hidden: true,
      organizerName: "Hamza",
    });
    expect(hidden.params.hidden).toBe(true);
    const unhidden = await updateCustomActivityInTx(env.tx, custom.id, {
      hidden: false,
      organizerName: "Hamza",
    });
    expect(unhidden.params.hidden).toBe(false);

    // Brand-new unused custom activity can be deleted cleanly
    const unused = await createCustomActivityInTx(env.tx, {
      name: "Unused Activity",
      spec: { kind: "simple", pointsPerSuccess: 5, maxSuccesses: 1 },
      organizerName: "Hamza",
    });
    await expect(deleteCustomActivityInTx(env.tx, unused.id)).resolves.toEqual({
      deletedId: unused.id,
    });
    expect(env.activities.some((a) => a.id === unused.id)).toBe(false);
  });

  it("scores custom ranking & custom simple activities live (insert, replace, cancel, ceiling) and renders rule-driven screens & team history", async () => {
    const env = createFakeCustomEnv();
    const customRank = await createCustomActivityInTx(env.tx, {
      name: "Side Pitch",
      spec: {
        kind: "ranking",
        place1: 20,
        place2: 15,
        place3: 10,
        others: 5,
        actionLabel: "Participated",
      },
      organizerName: "Hamza",
    });
    const customToggle = await createCustomActivityInTx(env.tx, {
      name: "Quick Bonus",
      spec: { kind: "simple", pointsPerSuccess: 12, maxSuccesses: 1 },
      organizerName: "Hamza",
    });

    // Live scoring on custom Ranking -> Participated (+5), 2nd place (+15 replaces), Undo (cancelled)
    const p1 = await setTeamPitchStateInTx(
      env.tx,
      customRank.id,
      1,
      { pitched: true, place: null },
      "Hamza",
      { ceilingOverride: 100 },
    );
    expect(p1.updatedRow.points).toBe(5);
    const p2 = await setTeamPitchStateInTx(
      env.tx,
      customRank.id,
      1,
      { pitched: true, place: 2 },
      "Hamza",
      { ceilingOverride: 100 },
    );
    expect(p2.updatedRow.points).toBe(15);

    // Live ceiling check on custom Simple Toggle (Team 1 has 15 active; ceiling 20 -> caps 12 -> 5 HP)
    const s1 = await setTeamTargetDigitsInTx(
      env.tx,
      customToggle.id,
      1,
      null,
      1,
      "Hamza",
      { ceilingOverride: 20 },
    );
    expect(s1.updatedRow).toMatchObject({
      simpleCount: 1,
      points: 5,
      computedPoints: 12,
      ceilingCapped: true,
    });

    // Undo Team 1 custom ranking
    await setTeamPitchStateInTx(
      env.tx,
      customRank.id,
      1,
      { pitched: false, place: null },
      "Hamza",
      { ceilingOverride: 100 },
    );

    // Team history shows "Not done" for unrecorded activities and custom format strings
    const historyModel = buildTeamHistoryViewModel({
      activities: [
        {
          id: customRank.id,
          name: customRank.name,
          sort_order: customRank.sort_order,
          rule_type: "ranking",
          params: customRank.params,
        },
        {
          id: customToggle.id,
          name: customToggle.name,
          sort_order: customToggle.sort_order,
          rule_type: "capped_counter",
          params: customToggle.params,
        },
        {
          id: "custom_multi",
          name: "Multi Counter",
          sort_order: 8,
          rule_type: "capped_counter",
          params: buildCustomActivityDefinition({
            spec: { kind: "simple", pointsPerSuccess: 3, maxSuccesses: 4 },
            organizer: "Hamza",
          }).params,
        },
      ],
      movements: [
        {
          id: 1,
          team_number: 2,
          kind: "activity",
          points: 15,
          status: "active",
          activity_id: customRank.id,
          label: null,
          title: customRank.name,
          result: {
            status: "pitched",
            place: 2,
            actionLabel: "Participated",
          },
          entered_by: "Hamza",
          created_at: "2026-12-06T12:00:00Z",
          cancelled_by: null,
          cancelled_at: null,
        },
        {
          id: 2,
          team_number: 2,
          kind: "activity",
          points: 12,
          status: "active",
          activity_id: customToggle.id,
          label: null,
          title: customToggle.name,
          result: { count: 1, targeted: false, unitLabel: "completion" },
          entered_by: "Hamza",
          created_at: "2026-12-06T12:01:00Z",
          cancelled_by: null,
          cancelled_at: null,
        },
        {
          id: 3,
          team_number: 2,
          kind: "activity",
          points: 6,
          status: "active",
          activity_id: "custom_multi",
          label: null,
          title: "Multi Counter",
          result: { count: 2, targeted: false, unitLabel: "time" },
          entered_by: "Hamza",
          created_at: "2026-12-06T12:02:00Z",
          cancelled_by: null,
          cancelled_at: null,
        },
      ],
      includeCancelled: false,
    });
    expect(historyModel.activities.map((a) => [a.activityId, a.resultText])).toEqual([
      [customRank.id, "2nd place"],
      [customToggle.id, "Done"],
      ["custom_multi", "2 times"],
    ]);

    const notDoneModel = buildTeamHistoryViewModel({
      activities: [
        {
          id: customToggle.id,
          name: customToggle.name,
          sort_order: customToggle.sort_order,
          rule_type: "capped_counter",
          params: customToggle.params,
        },
      ],
      movements: [],
      includeCancelled: false,
    });
    expect(notDoneModel.activities[0]).toMatchObject({
      done: false,
      statusLabel: "Not done",
      resultText: "Not done",
      points: 0,
    });

    // Screen readiness is rule-type driven (not ID-hardcoded)
    expect(isActivityScreenReady("ranking", customRank.params)).toBe(true);
    expect(isActivityScreenReady("capped_counter", customToggle.params)).toBe(
      true,
    );

    // Custom Ranking UI uses action_label ("Participated") instead of hardcoded IDs
    const rankingHtml = renderToStaticMarkup(
      React.createElement(PodiumRanking, {
        activity: {
          id: customRank.id,
          name: customRank.name,
          rule_type: "ranking",
          params: customRank.params as never,
          min_points: 0,
          max_points: 20,
          status: "open",
        },
        teams: [
          { number: 1, name: "Team Alpha" },
          { number: 2, name: "Team Beta" },
        ],
        initialStates: [{ team_number: 1, status: "pitched", place: null, data: {} }],
        initialMovements: [{ team_number: 1, points: 5, entered_by: "Hamza" }],
        initialTotals: [
          { team_number: 1, total: 5 },
          { team_number: 2, total: 0 },
        ],
        currencyShort: "HP",
      }),
    );
    expect(rankingHtml).toContain("Participated");
    expect(rankingHtml).toContain("1st: 20 HP · 2nd: 15 HP · 3rd: 10 HP · Other teams: 5 HP");
    expect(rankingHtml).toContain("1/2 teams scored");

    // Non-targeted CounterTable with max_units = 1 renders Done switch with zero Target team selector
    const toggleSnap: CounterSnapshot = {
      activity: {
        id: customToggle.id,
        name: customToggle.name,
        rule_type: "capped_counter",
        params: customToggle.params as never,
        min_points: 0,
        max_points: 12,
        status: "open",
        finished_at: null,
      },
      teams: [{ number: 1, name: "Team Alpha" }],
      earnedCeiling: 100,
      rows: [
        {
          teamNumber: 1,
          teamName: "Team Alpha",
          targets: {},
          legacyCount: 0,
          simpleCount: 1,
          perTarget: [],
          totalDigits: 1,
          points: 12,
          computedPoints: 12,
          rawPoints: 12,
          activityCapped: false,
          ceilingCapped: false,
          ceilingReached: false,
          totalHp: 12,
          earnedActivityHp: 12,
        },
      ],
    };
    const toggleHtml = renderToStaticMarkup(
      React.createElement(CounterTable, {
        initialSnapshot: toggleSnap,
        currencyShort: "HP",
      }),
    );
    expect(toggleHtml).toContain('role="switch"');
    expect(toggleHtml).toContain("Done");
    expect(toggleHtml).not.toContain("Target team");

    // Optimistic update on Simple Counter computes ceiling and delta cleanly
    const opt = applyOptimisticSimpleCounterChange(toggleSnap, 1, 0);
    expect(opt.rows[0].simpleCount).toBe(0);
    expect(opt.rows[0].points).toBe(0);
    expect(opt.rows[0].totalHp).toBe(0);

    // Hub renders "Add activity", "Custom" badge, menu trigger on custom card only, and collapsed "Hidden activities"
    const hubHtml = renderToStaticMarkup(
      React.createElement(ActivitiesHubView, {
        currencyShort: "HP",
        totalTeams: 2,
        initialActivities: [
          {
            id: "shark_tank_pitch",
            name: "Shark Tank Pitch",
            sort_order: 3,
            rule_type: "ranking",
            input_mode: "ranking_podium",
            params: env.activities[0].params,
            min_points: 0,
            max_points: 34,
            status: "open",
            custom: false,
            hidden: false,
            hasRecords: false,
            recordedCount: 0,
            totalTeams: 2,
            screenReady: true,
          },
          {
            id: customRank.id,
            name: customRank.name,
            sort_order: 6,
            rule_type: "ranking",
            input_mode: "ranking_podium",
            params: customRank.params,
            min_points: 0,
            max_points: 20,
            status: "open",
            custom: true,
            hidden: false,
            hasRecords: false,
            recordedCount: 0,
            totalTeams: 2,
            screenReady: true,
          },
          {
            id: customToggle.id,
            name: customToggle.name,
            sort_order: 7,
            rule_type: "capped_counter",
            input_mode: "counter",
            params: { ...customToggle.params, hidden: true },
            min_points: 0,
            max_points: 12,
            status: "open",
            custom: true,
            hidden: true,
            hasRecords: true,
            recordedCount: 1,
            totalTeams: 2,
            screenReady: true,
          },
        ],
      }),
    );
    expect(hubHtml).toContain("Add activity");
    expect(hubHtml).toContain("Custom");
    expect(hubHtml).toContain(`Actions for ${customRank.name}`);
    expect(hubHtml).not.toContain("Actions for Shark Tank Pitch");
    expect(hubHtml).toContain("Hidden activities (1)");
    expect(toSafeInt("2")).toBe(2);
  });

  it("excludes hidden custom activities from Corrections manual add list while retaining visible custom activities", async () => {
    vi.resetModules();
    vi.doMock("server-only", () => ({}));
    vi.doMock("@/lib/cache/serverCache", () => ({
      teamLedgerReadCache: { get: () => undefined, set: () => undefined },
    }));
    vi.doMock("@/lib/db/pg", () => ({
      withPgQuery: async <T>(fn: (db: TxClient) => Promise<T>) =>
        fn({
          async query<R>() {
            return {
              rows: [
                {
                  teams: [{ number: 1, name: "Team Alpha" }],
                  activities: [
                    { id: "shark_tank_pitch", name: "Shark Tank Pitch", params: {} },
                    { id: "custom_visible", name: "Visible Custom", params: { custom: true, hidden: false } },
                    { id: "custom_hidden", name: "Hidden Custom", params: { custom: true, hidden: true } },
                  ],
                  first_total: { team_number: 1, name: "Team Alpha", total: 0, rank: 1 },
                  movements: [],
                } as unknown as R,
              ],
              rowCount: 1,
            };
          },
        }),
    }));

    const { getCorrectionsBootstrapData } = await import(
      "@/lib/movements/ledgerService"
    );
    const data = await getCorrectionsBootstrapData();
    expect(data.activities).toEqual([
      { id: "shark_tank_pitch", name: "Shark Tank Pitch" },
      { id: "custom_visible", name: "Visible Custom" },
    ]);
  });
});
