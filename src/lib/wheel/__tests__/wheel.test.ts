import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { TxClient } from "@/lib/movements/cancellations";
import { startNextPresentationInTx } from "@/lib/evaluations/presentationsState";
import {
  computeTargetRotation,
  getSegmentIndexAtAngle,
  getSegmentTone,
} from "../wheelGeometry";
import {
  loadWheelSnapshotInTx,
  spinWheelInTx,
  type WheelSpinLogEntry,
} from "../wheelState";

interface FakeWheelDb {
  slotPurchasesStatus: "open" | "closed";
  slotDrawDone: boolean;
  slotDrawLog: WheelSpinLogEntry[];
  teams: Array<{ number: number; name: string }>;
  slots: Array<{
    number: number;
    start_time: string;
    team_number: number | null;
    origin: "purchase" | "draw" | null;
    assigned_at: string | null;
  }>;
  presentations: Map<
    number,
    { status: "upcoming" | "current" | "finished"; extra_seconds: number }
  >;
}

function createFakeWheelTx(overrides?: Partial<FakeWheelDb>) {
  const db: FakeWheelDb = {
    slotPurchasesStatus: "closed",
    slotDrawDone: false,
    slotDrawLog: [],
    teams: [
      { number: 1, name: "Team Alpha" },
      { number: 2, name: "Team Beta" },
      { number: 3, name: "Team Gamma" },
      { number: 4, name: "Team Delta" },
    ],
    slots: [
      // Deliberately give slot 4 an earlier start_time than slot 3 to test start_time ordering.
      {
        number: 1,
        start_time: "10:00:00",
        team_number: 2,
        origin: "purchase",
        assigned_at: "2026-12-03T09:00:00Z",
      },
      {
        number: 4,
        start_time: "10:10:00",
        team_number: null,
        origin: null,
        assigned_at: null,
      },
      {
        number: 2,
        start_time: "10:20:00",
        team_number: null,
        origin: null,
        assigned_at: null,
      },
      {
        number: 3,
        start_time: "10:30:00",
        team_number: null,
        origin: null,
        assigned_at: null,
      },
    ],
    presentations: new Map([
      [1, { status: "upcoming", extra_seconds: 30 }],
      [2, { status: "upcoming", extra_seconds: 0 }],
    ]),
    ...overrides,
  };

  let simulateConcurrentRaceOnNextUpdate = false;
  let seq = 1;

  const tx: TxClient = {
    async query<T>(text: string, values: unknown[] = []) {
      if (text.includes("pg_advisory_xact_lock")) {
        return { rows: [] as T[], rowCount: 0 };
      }

      if (text.includes("SELECT value FROM settings WHERE key = $1")) {
        const key = values[0] as string;
        const val =
          key === "slot_purchases_status"
            ? db.slotPurchasesStatus
            : key === "slot_draw_done"
              ? db.slotDrawDone
              : key === "slot_draw_log"
                ? db.slotDrawLog
                : undefined;
        return { rows: [{ value: val }] as T[], rowCount: val !== undefined ? 1 : 0 };
      }

      if (
        text.includes("FROM settings") &&
        text.includes("slot_purchases_status")
      ) {
        return {
          rows: [
            { key: "slot_purchases_status", value: db.slotPurchasesStatus },
            { key: "slot_draw_done", value: db.slotDrawDone },
          ] as T[],
          rowCount: 2,
        };
      }

      if (text.includes("SELECT value FROM settings WHERE key = 'slot_draw_log'")) {
        return {
          rows:
            db.slotDrawLog.length > 0
              ? ([{ value: db.slotDrawLog }] as T[])
              : ([] as T[]),
          rowCount: db.slotDrawLog.length > 0 ? 1 : 0,
        };
      }

      if (text.includes("INSERT INTO settings") && text.includes("'slot_draw_log'")) {
        db.slotDrawLog = JSON.parse(values[0] as string) as WheelSpinLogEntry[];
        return { rows: [] as T[], rowCount: 1 };
      }

      if (text.includes("INSERT INTO settings") && text.includes("'slot_draw_done'")) {
        db.slotDrawDone = true;
        return { rows: [] as T[], rowCount: 1 };
      }

      if (text.includes("FROM slots") && text.includes("WHERE team_number IS NULL")) {
        const free = db.slots
          .filter((s) => s.team_number === null)
          .sort((a, b) =>
            a.start_time.localeCompare(b.start_time) || a.number - b.number,
          );
        return {
          rows: free.map((s) => ({
            number: s.number,
            start_time: s.start_time.slice(0, 5),
          })) as T[],
          rowCount: free.length,
        };
      }

      if (
        text.includes("FROM teams t") &&
        text.includes("WHERE NOT EXISTS")
      ) {
        const taken = new Set(
          db.slots
            .map((s) => s.team_number)
            .filter((n): n is number => n !== null),
        );
        const eligible = db.teams
          .filter((t) => !taken.has(t.number))
          .sort((a, b) => a.number - b.number);
        return { rows: eligible as T[], rowCount: eligible.length };
      }

      if (text.includes("FROM slots s") && text.includes("LEFT JOIN teams t")) {
        const rows = [...db.slots]
          .sort(
            (a, b) =>
              a.start_time.localeCompare(b.start_time) || a.number - b.number,
          )
          .map((s) => {
            const t =
              s.team_number !== null
                ? db.teams.find((x) => x.number === s.team_number)
                : undefined;
            const pres =
              s.team_number !== null
                ? db.presentations.get(s.team_number)
                : undefined;
            return {
              number: s.number,
              start_time: s.start_time.slice(0, 5),
              team_number: s.team_number,
              origin: s.origin,
              assigned_at: s.assigned_at,
              team_name: t?.name ?? null,
              extra_seconds: pres?.extra_seconds ?? 0,
            };
          });
        return { rows: rows as T[], rowCount: rows.length };
      }

      if (text.includes("UPDATE slots") && text.includes("WHERE number = $2 AND team_number IS NULL")) {
        if (simulateConcurrentRaceOnNextUpdate) {
          simulateConcurrentRaceOnNextUpdate = false;
          return { rows: [] as T[], rowCount: 0 };
        }
        const [teamNum, slotNum] = values as [number, number];
        const target = db.slots.find(
          (s) => s.number === slotNum && s.team_number === null,
        );
        if (!target) {
          return { rows: [] as T[], rowCount: 0 };
        }
        target.team_number = teamNum;
        target.origin = "draw";
        target.assigned_at = `2026-12-03T10:00:0${seq++}.000Z`;
        return {
          rows: [{ number: target.number, assigned_at: target.assigned_at }] as T[],
          rowCount: 1,
        };
      }

      // Queries used by loadPresentationsOverviewInTx & startNextPresentationInTx
      if (text.includes("SELECT number FROM slots WHERE team_number IS NULL")) {
        const free = db.slots.filter((s) => s.team_number === null);
        return { rows: free.map((s) => ({ number: s.number })) as T[], rowCount: free.length };
      }
      if (text.includes("SELECT number, name FROM teams ORDER BY number ASC")) {
        return {
          rows: [...db.teams].sort((a, b) => a.number - b.number) as T[],
          rowCount: db.teams.length,
        };
      }
      if (text.includes("FROM slots") && text.includes("WHERE team_number IS NOT NULL")) {
        const assigned = db.slots
          .filter((s) => s.team_number !== null)
          .sort(
            (a, b) =>
              a.start_time.localeCompare(b.start_time) || a.number - b.number,
          )
          .map((s) => ({
            number: s.number,
            start_time: s.start_time.slice(0, 5),
            team_number: s.team_number,
          }));
        return { rows: assigned as T[], rowCount: assigned.length };
      }
      if (text.includes("FROM presentations") && text.includes("window_open")) {
        const rows = Array.from(db.presentations.entries()).map(([num, p]) => ({
          team_number: num,
          status: p.status,
          window_open: false,
          extra_seconds: p.extra_seconds,
          opened_at: null,
          closed_at: null,
        }));
        return { rows: rows as T[], rowCount: rows.length };
      }
      if (text.includes("FROM evaluations") && text.includes("GROUP BY team_number")) {
        return { rows: [] as T[], rowCount: 0 };
      }
      if (text.includes("FROM presentations") && text.includes("WHERE status = 'current'")) {
        const excludeTeam = values[0] as number | undefined;
        for (const [num, p] of db.presentations.entries()) {
          if (p.status === "current" && num !== excludeTeam) {
            return { rows: [{ team_number: num }] as T[], rowCount: 1 };
          }
        }
        return { rows: [] as T[], rowCount: 0 };
      }
      if (text.includes("SELECT number, name FROM teams WHERE number = $1")) {
        const team = db.teams.find((t) => t.number === values[0]);
        return { rows: (team ? [team] : []) as T[], rowCount: team ? 1 : 0 };
      }
      if (text.includes("SELECT status FROM presentations WHERE team_number = $1")) {
        const p = db.presentations.get(values[0] as number);
        return { rows: (p ? [{ status: p.status }] : []) as T[], rowCount: p ? 1 : 0 };
      }
      if (text.includes("INSERT INTO presentations")) {
        const teamNum = values[0] as number;
        const prev = db.presentations.get(teamNum);
        db.presentations.set(teamNum, {
          status: "current",
          extra_seconds: prev?.extra_seconds ?? 0,
        });
        return { rows: [] as T[], rowCount: 1 };
      }

      throw new Error(`Unexpected SQL in fake wheel tx: ${text}`);
    },
  };

  return {
    db,
    tx,
    triggerRaceOnNextUpdate: () => {
      simulateConcurrentRaceOnNextUpdate = true;
    },
  };
}

describe("Presentation order wheel geometry", () => {
  it("lands centered on the winning segment for every segment count 1..20 and every winner index", () => {
    for (let count = 1; count <= 20; count++) {
      for (let winner = 0; winner < count; winner++) {
        for (const startAngle of [0, 37.5, 412.25]) {
          const finalAngle = computeTargetRotation(startAngle, count, winner, 6);
          expect(finalAngle).toBeGreaterThanOrEqual(startAngle + 6 * 360);
          expect(getSegmentIndexAtAngle(finalAngle, count)).toBe(winner);
        }
      }
    }
  });

  it("never assigns adjacent matching tones around the circle for 2..20 segments", () => {
    for (let count = 2; count <= 20; count++) {
      const tones = Array.from({ length: count }, (_, i) =>
        getSegmentTone(i, count),
      );
      for (let i = 0; i < count; i++) {
        expect(tones[i]).not.toBe(tones[(i + 1) % count]);
      }
    }
  });
});

describe("Presentation order wheel server state & spin transactions", () => {
  it("excludes teams with purchased slots, draws lowest start_time free slots using crypto picker, appends log, and sets slot_draw_done on last spin", async () => {
    const { db, tx } = createFakeWheelTx();
    const initial = await loadWheelSnapshotInTx(tx, 5);

    // Team 2 purchased slot 1 -> only teams 1, 3, 4 remain eligible
    expect(initial.remainingTeams.map((t) => t.teamNumber)).toEqual([1, 3, 4]);
    expect(initial.slotDrawDone).toBe(false);

    // Spin 1: mock crypto picker returns index 1 -> Team 3; assigned to lowest start_time free slot (#4 at 10:10)
    const mockPicker = vi.fn().mockReturnValueOnce(1).mockReturnValueOnce(1);
    const spin1 = await spinWheelInTx(tx, {
      organizerName: "Hamza",
      baseMinutes: 5,
      randomIntFn: mockPicker,
    });
    expect(mockPicker).toHaveBeenCalledWith(0, 3);
    expect(spin1.team.teamNumber).toBe(3);
    expect(spin1.slot.slotNumber).toBe(4);
    expect(spin1.slot.startTime).toBe("10:10");
    expect(spin1.slot.origin).toBe("draw");
    expect(spin1.lastRemaining).toBe(false);
    expect(db.slotDrawDone).toBe(false);
    expect(db.slotDrawLog).toHaveLength(1);
    expect(db.slotDrawLog[0]).toMatchObject({
      slot: 4,
      team: 3,
      organizer: "Hamza",
    });
    expect(db.slotDrawLog[0].last_remaining).toBeUndefined();

    // Reload snapshot mid-draw -> reflects 2 assigned slots and remaining teams [1, 4]
    const reloaded = await loadWheelSnapshotInTx(tx, 5);
    expect(reloaded.remainingTeams.map((t) => t.teamNumber)).toEqual([1, 4]);
    expect(reloaded.remainingSlotsCount).toBe(2);
    expect(reloaded.slots.find((s) => s.slotNumber === 1)?.grantedTimeLabel).toBe("5 min");

    // Spin 2: picks index 1 -> Team 4 assigned to slot 2 (10:20)
    const spin2 = await spinWheelInTx(tx, {
      organizerName: "Dalila",
      baseMinutes: 5,
      randomIntFn: mockPicker,
    });
    expect(mockPicker).toHaveBeenCalledWith(0, 2);
    expect(spin2.team.teamNumber).toBe(4);
    expect(spin2.slot.slotNumber).toBe(2);
    expect(spin2.lastRemaining).toBe(false);
    expect(db.slotDrawDone).toBe(false);

    // Reveal 3 (last team left): NO random call is made -> Team 1 assigned directly to slot 3 (10:30), last_remaining: true
    const spin3 = await spinWheelInTx(tx, {
      organizerName: "Dalila",
      baseMinutes: 5,
      randomIntFn: mockPicker,
    });
    expect(mockPicker).toHaveBeenCalledTimes(2);
    expect(spin3.team.teamNumber).toBe(1);
    expect(spin3.slot.slotNumber).toBe(3);
    expect(spin3.slot.grantedTimeLabel).toBe("5 min + 30 s (5 min 30 s)");
    expect(spin3.lastRemaining).toBe(true);
    expect(spin3.remainingTeams).toEqual([]);
    expect(spin3.remainingSlots).toEqual([]);
    expect(db.slotDrawDone).toBe(true);
    expect(db.slotDrawLog).toHaveLength(3);
    expect(db.slotDrawLog[2]).toMatchObject({
      slot: 3,
      team: 1,
      organizer: "Dalila",
      last_remaining: true,
    });

    // Further spin refused when no free slots remain
    await expect(
      spinWheelInTx(tx, {
        organizerName: "Hamza",
        baseMinutes: 5,
      }),
    ).rejects.toMatchObject({ code: "DRAW_ALREADY_DONE", status: 409 });
  });

  it("handles starting with 1 eligible team without random draw and guards concurrent double call / open purchases / zero teams", async () => {
    const mockPicker = vi.fn(() => {
      throw new Error("Random picker must never be called when 1 team remains");
    });

    const singleStartDb = createFakeWheelTx({
      teams: [
        { number: 1, name: "Team Alpha" },
        { number: 2, name: "Team Beta" },
      ],
      slots: [
        {
          number: 1,
          start_time: "10:00:00",
          team_number: 2,
          origin: "purchase",
          assigned_at: "2026-12-03T09:00:00Z",
        },
        {
          number: 2,
          start_time: "10:15:00",
          team_number: null,
          origin: null,
          assigned_at: null,
        },
      ],
    });

    // Refuses last-team reveal when purchases are still open
    singleStartDb.db.slotPurchasesStatus = "open";
    await expect(
      spinWheelInTx(singleStartDb.tx, {
        organizerName: "Hamza",
        baseMinutes: 5,
        randomIntFn: mockPicker,
      }),
    ).rejects.toMatchObject({ code: "VALIDATION", status: 409 });
    expect(mockPicker).not.toHaveBeenCalled();

    // Close purchases -> first action is already last-remaining team assignment without random draw
    singleStartDb.db.slotPurchasesStatus = "closed";
    const [firstCall, secondCall] = await Promise.allSettled([
      spinWheelInTx(singleStartDb.tx, {
        organizerName: "Hamza",
        baseMinutes: 5,
        randomIntFn: mockPicker,
      }),
      spinWheelInTx(singleStartDb.tx, {
        organizerName: "Hamza",
        baseMinutes: 5,
        randomIntFn: mockPicker,
      }),
    ]);

    expect(mockPicker).not.toHaveBeenCalled();
    expect(firstCall.status).toBe("fulfilled");
    expect(secondCall.status).toBe("rejected");
    if (firstCall.status === "fulfilled") {
      expect(firstCall.value.team.teamNumber).toBe(1);
      expect(firstCall.value.slot.slotNumber).toBe(2);
      expect(firstCall.value.slot.origin).toBe("draw");
      expect(firstCall.value.lastRemaining).toBe(true);
    }
    if (secondCall.status === "rejected") {
      expect(["SLOT_TAKEN", "DRAW_ALREADY_DONE"]).toContain(
        (secondCall.reason as { code?: string }).code,
      );
      expect(secondCall.reason).toMatchObject({ status: 409 });
    }
    expect(singleStartDb.db.slotDrawDone).toBe(true);
    expect(singleStartDb.db.slotDrawLog).toHaveLength(1);
    expect(singleStartDb.db.slotDrawLog[0].last_remaining).toBe(true);

    // Subsequent call when 0 teams remain is rejected with DRAW_ALREADY_DONE
    await expect(
      spinWheelInTx(singleStartDb.tx, {
        organizerName: "Hamza",
        baseMinutes: 5,
        randomIntFn: mockPicker,
      }),
    ).rejects.toMatchObject({ code: "DRAW_ALREADY_DONE", status: 409 });
  });

  it("refuses spin when purchases are open, when counts mismatch, or on conditional update race", async () => {
    const openDb = createFakeWheelTx({ slotPurchasesStatus: "open" });
    await expect(
      spinWheelInTx(openDb.tx, { organizerName: "Hamza", baseMinutes: 5 }),
    ).rejects.toMatchObject({ code: "VALIDATION", status: 409 });

    // Configuration mismatch: 3 free slots vs 2 eligible teams
    const mismatchDb = createFakeWheelTx({
      teams: [
        { number: 1, name: "Team Alpha" },
        { number: 2, name: "Team Beta" },
        { number: 3, name: "Team Gamma" },
      ],
    });
    await expect(
      spinWheelInTx(mismatchDb.tx, { organizerName: "Hamza", baseMinutes: 5 }),
    ).rejects.toMatchObject({ code: "VALIDATION", status: 409 });

    // Conditional UPDATE race -> 409 SLOT_TAKEN and log untouched
    const raceDb = createFakeWheelTx();
    raceDb.triggerRaceOnNextUpdate();
    await expect(
      spinWheelInTx(raceDb.tx, {
        organizerName: "Hamza",
        baseMinutes: 5,
        randomIntFn: () => 0,
      }),
    ).rejects.toMatchObject({ code: "SLOT_TAKEN", status: 409 });
    expect(raceDb.db.slotDrawLog).toEqual([]);
  });

  it("advances presentations sequentially with startNextPresentationInTx in slot start_time order and refuses if a team is already current", async () => {
    const { db, tx } = createFakeWheelTx();
    await spinWheelInTx(tx, {
      organizerName: "Hamza",
      baseMinutes: 5,
      randomIntFn: () => 0, // Team 1 -> slot 4 (10:10)
    });
    await spinWheelInTx(tx, {
      organizerName: "Hamza",
      baseMinutes: 5,
      randomIntFn: () => 0, // Team 3 -> slot 2 (10:20)
    });
    await spinWheelInTx(tx, {
      organizerName: "Hamza",
      baseMinutes: 5,
      randomIntFn: () => 0, // Team 4 -> slot 3 (10:30)
    });

    // Order is Team 2 (10:00) -> Team 1 (10:10) -> Team 3 (10:20) -> Team 4 (10:30)
    const first = await startNextPresentationInTx(tx, 5);
    expect(first).toBe(2);
    expect(db.presentations.get(2)?.status).toBe("current");

    // Refuses starting next while Team 2 is still presenting
    await expect(startNextPresentationInTx(tx, 5)).rejects.toMatchObject({
      status: 409,
    });

    // Finish Team 2 manually in fake state -> Start next moves to Team 1 (10:10)
    db.presentations.set(2, { status: "finished", extra_seconds: 0 });
    const second = await startNextPresentationInTx(tx, 5);
    expect(second).toBe(1);
    expect(db.presentations.get(1)?.status).toBe("current");
  });

  it("confirms the obsolete all-at-once draw route was deleted", () => {
    const oldRoute = path.resolve(
      process.cwd(),
      "src/app/api/tech/purchases/slots/draw/route.ts",
    );
    expect(existsSync(oldRoute)).toBe(false);
  });
});
