import { describe, expect, it } from "vitest";
import { MovementError } from "@/lib/movements/errors";
import type { TxClient } from "@/lib/movements/cancellations";
import {
  applyRankingDraftMutation,
  formatOrdinalPlace,
  formatRankingStatusLabel,
  getEffectiveTeamStatus,
  isTeamParticipating,
  type ActivityTeamStateRecord,
} from "../rankingState";

interface FakeActivity {
  id: string;
  rule_type: string;
  status: "open" | "finished";
  params: {
    podium_points: number[];
    participation_points: number;
    participation_default: "present" | "absent";
    absence_points: number;
  };
}

function createFakeTx(initial?: {
  activity?: Partial<FakeActivity>;
  teams?: number[];
  states?: ActivityTeamStateRecord[];
}): TxClient & { states: ActivityTeamStateRecord[] } {
  const activity: FakeActivity = {
    id: initial?.activity?.id ?? "shark_tank_pitch",
    rule_type: initial?.activity?.rule_type ?? "ranking",
    status: initial?.activity?.status ?? "open",
    params: initial?.activity?.params ?? {
      podium_points: [15, 13, 10],
      participation_points: 6,
      participation_default: "absent",
      absence_points: 0,
    },
  };
  const teams = new Set(initial?.teams ?? [1, 2, 3, 4]);
  const states: ActivityTeamStateRecord[] = [...(initial?.states ?? [])];

  return {
    states,
    async query<T>(text: string, values: unknown[] = []) {
      if (text.includes("FROM activities")) {
        return {
          rows: (values[0] === activity.id ? [activity] : []) as T[],
          rowCount: values[0] === activity.id ? 1 : 0,
        };
      }
      if (text.includes("FROM teams")) {
        const teamNum = values[0] as number;
        return {
          rows: (teams.has(teamNum) ? [{ number: teamNum }] : []) as T[],
          rowCount: teams.has(teamNum) ? 1 : 0,
        };
      }
      if (text.includes("SELECT status FROM activity_team_state")) {
        const teamNum = values[1] as number;
        const found = states.find((s) => s.team_number === teamNum);
        return {
          rows: (found ? [{ status: found.status }] : []) as T[],
          rowCount: found ? 1 : 0,
        };
      }
      if (text.includes("SELECT status, place FROM activity_team_state")) {
        const teamNum = values[1] as number;
        const found = states.find((s) => s.team_number === teamNum);
        return {
          rows: (found ? [{ status: found.status, place: found.place }] : []) as T[],
          rowCount: found ? 1 : 0,
        };
      }
      if (text.includes("AND team_number <> $3")) {
        if (text.startsWith("SELECT team_number FROM activity_team_state")) {
          const place = values[1] as number;
          const excludeTeam = values[2] as number;
          const found = states.find(
            (s) => s.place === place && s.team_number !== excludeTeam,
          );
          return {
            rows: (found ? [{ team_number: found.team_number }] : []) as T[],
            rowCount: found ? 1 : 0,
          };
        }
        if (text.startsWith("UPDATE activity_team_state")) {
          const place = values[1] as number;
          const excludeTeam = values[2] as number;
          for (const s of states) {
            if (s.place === place && s.team_number !== excludeTeam) {
              s.place = null;
            }
          }
          return { rows: [] as T[], rowCount: 1 };
        }
      }
      if (text.startsWith("UPDATE activity_team_state")) {
        const place = values[1] as number;
        for (const s of states) {
          if (s.place === place) {
            s.place = null;
          }
        }
        return { rows: [] as T[], rowCount: 1 };
      }
      if (text.startsWith("INSERT INTO activity_team_state")) {
        const teamNum = values[1] as number;
        const status = values[2] as string | null;
        const place = values.length >= 4 ? (values[3] as number | null) : null;
        const idx = states.findIndex((s) => s.team_number === teamNum);
        if (idx >= 0) {
          states[idx] = {
            ...states[idx],
            status,
            place: text.includes("place = EXCLUDED.place") || text.includes("place = NULL")
              ? place
              : states[idx].place,
          };
        } else {
          states.push({ team_number: teamNum, status, place, data: {} });
        }
        return { rows: [] as T[], rowCount: 1 };
      }
      if (text.includes("SELECT team_number, status, place, data")) {
        const sorted = [...states].sort((a, b) => a.team_number - b.team_number);
        return { rows: sorted as T[], rowCount: sorted.length };
      }
      throw new Error(`Unexpected SQL in test: ${text}`);
    },
  };
}

describe("rankingState helpers", () => {
  it("formats ordinal places and status labels cleanly", () => {
    expect(formatOrdinalPlace(1)).toBe("1st");
    expect(formatOrdinalPlace(2)).toBe("2nd");
    expect(formatOrdinalPlace(3)).toBe("3rd");
    expect(formatOrdinalPlace(4)).toBe("4th");

    expect(getEffectiveTeamStatus(null, "absent")).toBe("upcoming");
    expect(getEffectiveTeamStatus(null, "present")).toBe("present");
    expect(isTeamParticipating("upcoming", "absent")).toBe(false);
    expect(isTeamParticipating("pitched", "absent")).toBe(true);
    expect(isTeamParticipating(null, "present")).toBe(true);
    expect(isTeamParticipating("absent", "present")).toBe(false);
    expect(formatRankingStatusLabel("pitched", "absent")).toBe("Pitched");
    expect(formatRankingStatusLabel("absent", "present")).toBe("Absent");
  });

  it("clears place automatically when unmarking or marking a team absent", async () => {
    const tx = createFakeTx({
      states: [{ team_number: 1, status: "pitched", place: 1, data: {} }],
    });

    const res = await applyRankingDraftMutation(tx, "shark_tank_pitch", {
      type: "set_status",
      teamNumber: 1,
      status: "upcoming",
    });

    expect(res.states).toEqual([
      { team_number: 1, status: "upcoming", place: null, data: {} },
    ]);
  });

  it("blocks assigning a place to a non-participating team or duplicating places", async () => {
    const tx = createFakeTx({
      states: [
        { team_number: 1, status: "pitched", place: 1, data: {} },
        { team_number: 2, status: "upcoming", place: null, data: {} },
        { team_number: 3, status: "pitched", place: null, data: {} },
      ],
    });

    await expect(
      applyRankingDraftMutation(tx, "shark_tank_pitch", {
        type: "set_team_place",
        teamNumber: 2,
        place: 2,
      }),
    ).rejects.toThrow(MovementError);

    await expect(
      applyRankingDraftMutation(tx, "shark_tank_pitch", {
        type: "set_team_place",
        teamNumber: 3,
        place: 1,
      }),
    ).rejects.toThrow(/1st place is already assigned/i);
  });

  it("supports Random Object Game podium slot assignment with uniqueness across slots", async () => {
    const tx = createFakeTx({
      activity: {
        id: "random_object_game",
        params: {
          podium_points: [34, 24, 14],
          participation_points: 4,
          participation_default: "present",
          absence_points: 0,
        },
      },
      states: [{ team_number: 1, status: "present", place: 1, data: {} }],
    });

    const swapped = await applyRankingDraftMutation(tx, "random_object_game", {
      type: "set_podium_slot",
      place: 1,
      teamNumber: 2,
    });
    expect(swapped.states.find((s) => s.team_number === 1)?.place).toBeNull();
    expect(swapped.states.find((s) => s.team_number === 2)?.place).toBe(1);

    await expect(
      applyRankingDraftMutation(tx, "random_object_game", {
        type: "set_podium_slot",
        place: 2,
        teamNumber: 2,
      }),
    ).rejects.toThrow(/already holds 1st place/i);
  });

  it("refuses mutations once activity is finished", async () => {
    const tx = createFakeTx({
      activity: { status: "finished" },
    });

    await expect(
      applyRankingDraftMutation(tx, "shark_tank_pitch", {
        type: "set_status",
        teamNumber: 1,
        status: "pitched",
      }),
    ).rejects.toMatchObject({ code: "ACTIVITY_FINISHED", status: 409 });
  });
});
