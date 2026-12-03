import { describe, expect, it } from "vitest";
import type { TxClient } from "@/lib/movements/cancellations";
import { loadCounterSnapshot, setCounterDraftInTx } from "../counterState";

function createFakeCounterTx(options?: {
  status?: "open" | "finished";
  states?: Array<{ team_number: number; status: string | null; data: unknown }>;
}): TxClient {
  const activity = {
    id: "secret_card_deduction",
    name: "Secret Card Deduction",
    rule_type: "capped_counter" as const,
    params: {
      points_per_unit: 4,
      unit_label: "chiffre correct",
      max_units: 4,
      cap_points: 16,
      floor_points: 0,
    },
    min_points: 0,
    max_points: 16,
    status: options?.status ?? ("open" as const),
    finished_at: options?.status === "finished" ? "2026-12-03T12:00:00Z" : null,
  };
  const teams = [
    { number: 1, name: "Team Alpha" },
    { number: 2, name: "Team Beta" },
  ];
  const states: Array<{ team_number: number; status: string | null; data: unknown }> = [
    ...(options?.states ?? []),
  ];

  return {
    async query<T>(text: string, values: unknown[] = []) {
      if (text.includes("FROM activities")) {
        return {
          rows: (values[0] === activity.id ? [activity] : []) as T[],
          rowCount: values[0] === activity.id ? 1 : 0,
        };
      }
      if (text.includes("FROM teams WHERE number = $1")) {
        const found = teams.find((t) => t.number === values[0]);
        return { rows: (found ? [found] : []) as T[], rowCount: found ? 1 : 0 };
      }
      if (text.includes("FROM teams ORDER BY")) {
        return { rows: teams as T[], rowCount: teams.length };
      }
      if (text.includes("FROM activity_team_state")) {
        return { rows: states as T[], rowCount: states.length };
      }
      if (text.startsWith("INSERT INTO activity_team_state")) {
        const [, teamNum, status, dataJson] = values as [
          string,
          number,
          string,
          string,
        ];
        const parsedData = JSON.parse(dataJson) as unknown;
        const idx = states.findIndex((s) => s.team_number === teamNum);
        if (idx >= 0) {
          states[idx] = { team_number: teamNum, status, data: parsedData };
        } else {
          states.push({ team_number: teamNum, status, data: parsedData });
        }
        return { rows: [] as T[], rowCount: 1 };
      }
      if (text.includes("FROM point_movements")) {
        return { rows: [] as T[], rowCount: 0 };
      }
      throw new Error(`Unexpected SQL in test: ${text}`);
    },
  };
}

describe("counterState transactions", () => {
  it("persists draft counts in activity_team_state and computes live points", async () => {
    const tx = createFakeCounterTx();

    const snap1 = await setCounterDraftInTx(tx, "secret_card_deduction", 1, 3);
    expect(snap1.rows[0]).toMatchObject({
      teamNumber: 1,
      count: 3,
      points: 12,
    });
    expect(snap1.rows[1]).toMatchObject({
      teamNumber: 2,
      count: 0,
      points: 0,
    });

    const reloaded = await loadCounterSnapshot(tx, "secret_card_deduction");
    expect(reloaded.rows[0].count).toBe(3);
  });

  it("rejects out-of-range counts and mutations when activity is finished", async () => {
    const openTx = createFakeCounterTx();
    await expect(
      setCounterDraftInTx(openTx, "secret_card_deduction", 1, 5),
    ).rejects.toMatchObject({ code: "VALIDATION", status: 400 });

    const finishedTx = createFakeCounterTx({ status: "finished" });
    await expect(
      setCounterDraftInTx(finishedTx, "secret_card_deduction", 1, 2),
    ).rejects.toMatchObject({ code: "ACTIVITY_FINISHED", status: 409 });
  });
});
