import { describe, expect, it } from "vitest";
import {
  cancelMovementInTx,
  type TxClient,
} from "@/lib/movements/cancellations";
import {
  closeSlotPurchasesInTx,
  closeTimePurchasesInTx,
  cryptoShuffle,
  purchaseExtraTimeInTx,
  purchaseSlotInTx,
} from "../purchasesState";
import {
  formatExtraTimeDuration,
  formatMovementDisplayTitle,
} from "../formatters";

interface FakePurchaseDbState {
  slotPurchasesStatus: "open" | "closed";
  timePurchasesStatus: "open" | "closed";
  slotDrawDone: boolean;
  teams: Array<{ number: number; name: string }>;
  slots: Array<{
    number: number;
    start_time: string;
    team_number: number | null;
    origin: "purchase" | "draw" | null;
    assigned_at: string | null;
  }>;
  tiers: Array<{ added_seconds: number; total_cost: number }>;
  presentations: Map<number, { extra_seconds: number; extra_time_paid: number }>;
  movements: Array<{
    id: number;
    team_number: number;
    kind: "activity" | "slot_purchase" | "time_purchase" | "transfer" | "manual";
    points: number;
    status: "active" | "cancelled";
    result: Record<string, unknown>;
  }>;
}

function createFakePurchaseTx(
  overrides?: Partial<FakePurchaseDbState>,
): { tx: TxClient; db: FakePurchaseDbState } {
  const db: FakePurchaseDbState = {
    slotPurchasesStatus: "open",
    timePurchasesStatus: "open",
    slotDrawDone: false,
    teams: [
      { number: 1, name: "Team Alpha" },
      { number: 2, name: "Team Beta" },
      { number: 3, name: "Team Gamma" },
      { number: 4, name: "Team Delta" },
    ],
    slots: [
      { number: 1, start_time: "10:00", team_number: null, origin: null, assigned_at: null },
      { number: 2, start_time: "10:12", team_number: null, origin: null, assigned_at: null },
      { number: 3, start_time: "10:24", team_number: null, origin: null, assigned_at: null },
      { number: 4, start_time: "10:36", team_number: null, origin: null, assigned_at: null },
    ],
    tiers: [
      { added_seconds: 30, total_cost: 12 },
      { added_seconds: 60, total_cost: 17 },
      { added_seconds: 90, total_cost: 20 },
      { added_seconds: 120, total_cost: 25 },
    ],
    presentations: new Map(),
    movements: [
      { id: 1, team_number: 1, kind: "activity", points: 62, status: "active", result: {} },
      { id: 2, team_number: 2, kind: "activity", points: 19, status: "active", result: {} },
      { id: 3, team_number: 3, kind: "activity", points: 50, status: "active", result: {} },
      { id: 4, team_number: 4, kind: "activity", points: 80, status: "active", result: {} },
    ],
    ...overrides,
  };

  let nextMovementId = db.movements.reduce((m, r) => Math.max(m, r.id), 0) + 1;

  const tx: TxClient = {
    async query<T>(text: string, values: unknown[] = []) {
      if (text.includes("SELECT value FROM settings")) {
        const key =
          (values[0] as string | undefined) ??
          (text.includes("'slot_purchases_status'")
            ? "slot_purchases_status"
            : text.includes("'time_purchases_status'")
              ? "time_purchases_status"
              : "slot_draw_done");
        const val =
          key === "slot_purchases_status"
            ? db.slotPurchasesStatus
            : key === "time_purchases_status"
              ? db.timePurchasesStatus
              : db.slotDrawDone;
        return { rows: [{ value: val }] as T[], rowCount: 1 };
      }

      if (text.includes("slot_purchases_status") && text.includes("closed")) {
        db.slotPurchasesStatus = "closed";
        return { rows: [] as T[], rowCount: 1 };
      }
      if (text.includes("time_purchases_status") && text.includes("closed")) {
        db.timePurchasesStatus = "closed";
        return { rows: [] as T[], rowCount: 1 };
      }

      if (text.includes("WHERE key = 'slot_draw_done' AND value = 'false'")) {
        if (db.slotDrawDone) {
          return { rows: [] as T[], rowCount: 0 };
        }
        db.slotDrawDone = true;
        return { rows: [{ key: "slot_draw_done" }] as T[], rowCount: 1 };
      }

      if (text.includes("FROM teams WHERE number = $1")) {
        const team = db.teams.find((t) => t.number === values[0]);
        return { rows: (team ? [team] : []) as T[], rowCount: team ? 1 : 0 };
      }

      if (text.includes("FROM slots WHERE team_number = $1")) {
        const slot = db.slots.find((s) => s.team_number === values[0]);
        return {
          rows: (slot ? [{ number: slot.number }] : []) as T[],
          rowCount: slot ? 1 : 0,
        };
      }

      if (text.includes("FROM slots WHERE number = $1")) {
        const slot = db.slots.find((s) => s.number === values[0]);
        return {
          rows: (slot ? [{ number: slot.number }] : []) as T[],
          rowCount: slot ? 1 : 0,
        };
      }

      if (text.includes("FROM slots") && text.includes("team_number IS NULL")) {
        const free = db.slots
          .filter((s) => s.team_number === null)
          .sort((a, b) => a.number - b.number);
        return { rows: free as T[], rowCount: free.length };
      }

      if (text.includes("FROM teams t") && text.includes("NOT EXISTS")) {
        const taken = new Set(
          db.slots.map((s) => s.team_number).filter((n): n is number => n !== null),
        );
        const freeTeams = db.teams
          .filter((t) => !taken.has(t.number))
          .sort((a, b) => a.number - b.number);
        return { rows: freeTeams as T[], rowCount: freeTeams.length };
      }

      if (text.includes("SUM(points)") && text.includes("FROM point_movements")) {
        const teamNumber = values[0] as number;
        const balance = db.movements
          .filter((m) => m.team_number === teamNumber && m.status === "active")
          .reduce((acc, m) => acc + m.points, 0);
        return { rows: [{ balance }] as T[], rowCount: 1 };
      }

      if (text.includes("SUM(-points)") && text.includes("time_purchase")) {
        const teamNumber = values[0] as number;
        const total_paid = db.movements
          .filter(
            (m) =>
              m.team_number === teamNumber &&
              m.kind === "time_purchase" &&
              m.status === "active",
          )
          .reduce((acc, m) => acc + -m.points, 0);
        return { rows: [{ total_paid }] as T[], rowCount: 1 };
      }

      if (text.startsWith("UPDATE slots") && text.includes("team_number = NULL")) {
        const teamNumber = values[0] as number;
        for (const slot of db.slots) {
          if (slot.team_number === teamNumber && slot.origin === "purchase") {
            slot.team_number = null;
            slot.origin = null;
            slot.assigned_at = null;
          }
        }
        return { rows: [] as T[], rowCount: 1 };
      }

      if (text.startsWith("UPDATE slots") && text.includes("origin = 'purchase'")) {
        const [teamNumber, slotNumber] = values as [number, number];
        const slot = db.slots.find(
          (s) => s.number === slotNumber && s.team_number === null,
        );
        if (!slot) return { rows: [] as T[], rowCount: 0 };
        slot.team_number = teamNumber;
        slot.origin = "purchase";
        slot.assigned_at = "2026-12-03T10:00:00Z";
        return { rows: [slot] as T[], rowCount: 1 };
      }

      if (text.startsWith("UPDATE slots") && text.includes("origin = 'draw'")) {
        const [teamNumber, slotNumber] = values as [number, number];
        const slot = db.slots.find(
          (s) => s.number === slotNumber && s.team_number === null,
        );
        if (!slot) return { rows: [] as T[], rowCount: 0 };
        slot.team_number = teamNumber;
        slot.origin = "draw";
        slot.assigned_at = "2026-12-03T10:00:00Z";
        return { rows: [{ number: slot.number }] as T[], rowCount: 1 };
      }

      if (text.includes("FROM extra_time_tiers") && text.includes("added_seconds = $1")) {
        const tier = db.tiers.find((t) => t.added_seconds === values[0]);
        return { rows: (tier ? [tier] : []) as T[], rowCount: tier ? 1 : 0 };
      }

      if (text.includes("FROM extra_time_tiers") && text.includes("total_cost = $1")) {
        const tier = db.tiers.find((t) => t.total_cost === values[0]);
        return {
          rows: (tier ? [{ added_seconds: tier.added_seconds }] : []) as T[],
          rowCount: tier ? 1 : 0,
        };
      }

      if (text.includes("FROM presentations")) {
        const p = db.presentations.get(values[0] as number);
        return { rows: (p ? [p] : []) as T[], rowCount: p ? 1 : 0 };
      }

      if (text.startsWith("INSERT INTO presentations")) {
        const [teamNum, sec, paid] = values as [number, number, number];
        db.presentations.set(teamNum, {
          extra_seconds: sec,
          extra_time_paid: paid,
        });
        return { rows: [] as T[], rowCount: 1 };
      }

      if (text.startsWith("INSERT INTO point_movements")) {
        const [teamNumber, points, resultJson] = values as [
          number,
          number,
          string,
        ];
        const kind = text.includes("'slot_purchase'")
          ? ("slot_purchase" as const)
          : ("time_purchase" as const);
        const row = {
          id: nextMovementId++,
          team_number: teamNumber,
          kind,
          points,
          status: "active" as const,
          result: JSON.parse(resultJson) as Record<string, unknown>,
        };
        db.movements.push(row);
        return { rows: [{ id: row.id }] as T[], rowCount: 1 };
      }

      if (text.includes("FROM point_movements") && text.includes("WHERE id = $1")) {
        const m = db.movements.find((item) => item.id === values[0]);
        return {
          rows: (m ? [{ ...m, activity_id: null, label: null, rule_snapshot: null, entered_by: "Hamza", transfer_id: null, related_team: null, digit_position: null }] : []) as T[],
          rowCount: m ? 1 : 0,
        };
      }

      if (text.startsWith("UPDATE point_movements") && text.includes("status = 'cancelled'")) {
        const m = db.movements.find(
          (item) => item.id === values[0] && item.status === "active",
        );
        if (!m) return { rows: [] as T[], rowCount: 0 };
        m.status = "cancelled";
        return {
          rows: [{ id: m.id, team_number: m.team_number }] as T[],
          rowCount: 1,
        };
      }

      throw new Error(`Unexpected SQL in test: ${text}`);
    },
  };

  return { tx, db };
}

describe("purchases state & cancellation rules", () => {
  it("handles slot purchase, prevents duplicate team/slot or low balance, and rejects when closed", async () => {
    const { tx } = createFakePurchaseTx();

    const first = await purchaseSlotInTx(tx, {
      teamNumber: 1,
      slotNumber: 4,
      slotPrice: 25,
      organizerName: "Hamza",
    });
    expect(first.pricePaid).toBe(25);
    expect(first.newBalance).toBe(37);

    await expect(
      purchaseSlotInTx(tx, {
        teamNumber: 1,
        slotNumber: 2,
        slotPrice: 25,
        organizerName: "Hamza",
      }),
    ).rejects.toMatchObject({ code: "ALREADY_SERVED", status: 409 });

    await expect(
      purchaseSlotInTx(tx, {
        teamNumber: 3,
        slotNumber: 4,
        slotPrice: 25,
        organizerName: "Hamza",
      }),
    ).rejects.toMatchObject({ code: "SLOT_TAKEN", status: 409 });

    await expect(
      purchaseSlotInTx(tx, {
        teamNumber: 2,
        slotNumber: 1,
        slotPrice: 25,
        organizerName: "Hamza",
      }),
    ).rejects.toMatchObject({ code: "INSUFFICIENT_BALANCE", status: 409 });

    await closeSlotPurchasesInTx(tx);
    await expect(
      purchaseSlotInTx(tx, {
        teamNumber: 4,
        slotNumber: 1,
        slotPrice: 25,
        organizerName: "Hamza",
      }),
    ).rejects.toMatchObject({ code: "PURCHASES_CLOSED", status: 409 });
  });

  it("cryptoShuffle preserves elements and blocks purchase once slot purchases are closed", async () => {
    const { tx } = createFakePurchaseTx();
    await purchaseSlotInTx(tx, {
      teamNumber: 1,
      slotNumber: 4,
      slotPrice: 25,
      organizerName: "Hamza",
    });

    await closeSlotPurchasesInTx(tx);
    await expect(
      purchaseSlotInTx(tx, {
        teamNumber: 2,
        slotNumber: 1,
        slotPrice: 25,
        organizerName: "Hamza",
      }),
    ).rejects.toMatchObject({ code: "PURCHASES_CLOSED", status: 409 });

    const shuffled = cryptoShuffle([1, 2, 3, 4, 5]);
    expect(shuffled.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5]);
  });

  it("charges upgrade difference for extra time and rejects same/downgrade, insufficient balance, and closed state", async () => {
    const { tx, db } = createFakePurchaseTx();

    const initial = await purchaseExtraTimeInTx(tx, {
      teamNumber: 1,
      tierSeconds: 30,
      organizerName: "Hamza",
    });
    expect(initial.pricePaid).toBe(12);
    expect(initial.newBalance).toBe(50);

    const upgrade = await purchaseExtraTimeInTx(tx, {
      teamNumber: 1,
      tierSeconds: 60,
      organizerName: "Hamza",
    });
    expect(upgrade.pricePaid).toBe(5);
    expect(upgrade.totalPaid).toBe(17);
    expect(upgrade.newBalance).toBe(45);
    expect(db.presentations.get(1)).toEqual({
      extra_seconds: 60,
      extra_time_paid: 17,
    });

    const upgradeToMax = await purchaseExtraTimeInTx(tx, {
      teamNumber: 1,
      tierSeconds: 120,
      organizerName: "Hamza",
    });
    expect(upgradeToMax.pricePaid).toBe(8);
    expect(upgradeToMax.totalPaid).toBe(25);
    expect(upgradeToMax.newBalance).toBe(37);
    expect(db.presentations.get(1)).toEqual({
      extra_seconds: 120,
      extra_time_paid: 25,
    });

    const midTier = await purchaseExtraTimeInTx(tx, {
      teamNumber: 3,
      tierSeconds: 90,
      organizerName: "Hamza",
    });
    expect(midTier.pricePaid).toBe(20);
    expect(midTier.newBalance).toBe(30);

    await expect(
      purchaseExtraTimeInTx(tx, {
        teamNumber: 1,
        tierSeconds: 30,
        organizerName: "Hamza",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION", status: 409 });

    await expect(
      purchaseExtraTimeInTx(tx, {
        teamNumber: 2,
        tierSeconds: 90,
        organizerName: "Hamza",
      }),
    ).rejects.toMatchObject({ code: "INSUFFICIENT_BALANCE", status: 409 });

    await closeTimePurchasesInTx(tx);
    await expect(
      purchaseExtraTimeInTx(tx, {
        teamNumber: 4,
        tierSeconds: 30,
        organizerName: "Hamza",
      }),
    ).rejects.toMatchObject({ code: "PURCHASES_CLOSED", status: 409 });
  });

  it("frees slots and recomputes extra time tiers cleanly on cancellation while open, refusing once closed", async () => {
    const { tx, db } = createFakePurchaseTx();

    const slotRes = await purchaseSlotInTx(tx, {
      teamNumber: 1,
      slotNumber: 2,
      slotPrice: 25,
      organizerName: "Hamza",
    });

    await cancelMovementInTx(tx, {
      movementId: slotRes.movementId,
      organizerName: "Hamza",
    });
    expect(db.slots.find((s) => s.number === 2)?.team_number).toBeNull();

    // Time upgrade + cancellation rollback to previous tier
    const t1 = await purchaseExtraTimeInTx(tx, {
      teamNumber: 4,
      tierSeconds: 30,
      organizerName: "Hamza",
    });
    const t2 = await purchaseExtraTimeInTx(tx, {
      teamNumber: 4,
      tierSeconds: 60,
      organizerName: "Hamza",
    });

    await cancelMovementInTx(tx, {
      movementId: t2.movementId,
      organizerName: "Hamza",
    });
    expect(db.presentations.get(4)).toEqual({
      extra_seconds: 30,
      extra_time_paid: 12,
    });

    // Closing blocks remaining cancellation
    await closeTimePurchasesInTx(tx);
    await expect(
      cancelMovementInTx(tx, {
        movementId: t1.movementId,
        organizerName: "Hamza",
      }),
    ).rejects.toMatchObject({ code: "PURCHASES_CLOSED", status: 409 });
  });

  it("formats history titles cleanly for slot and extra time purchases", () => {
    expect(formatExtraTimeDuration(30)).toBe("+30 s");
    expect(formatExtraTimeDuration(60)).toBe("+1 min");
    expect(formatExtraTimeDuration(90)).toBe("+1 min 30 s");
    expect(formatExtraTimeDuration(120)).toBe("+2 min");
    expect(
      formatMovementDisplayTitle("slot_purchase", "Achat de creneau", {
        slotNumber: 4,
      }),
    ).toBe("Slot purchase: slot 4");
    expect(
      formatMovementDisplayTitle("time_purchase", "Temps supplementaire", {
        addedSeconds: 60,
      }),
    ).toBe("Extra time: +1 min");
  });
});
