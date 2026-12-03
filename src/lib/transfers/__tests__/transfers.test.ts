import { describe, expect, it } from "vitest";
import {
  cancelMovementInTx,
  type TxClient,
} from "@/lib/movements/cancellations";
import {
  MovementError,
  NEGATIVE_TOTAL_MESSAGE,
  mapPgError,
} from "@/lib/movements/errors";
import { formatMovementDisplayTitle } from "@/lib/purchases/formatters";
import {
  createTransferInTx,
  loadTransfersSnapshotInTx,
} from "../transfersState";

interface FakeTransferMovement {
  id: number;
  team_number: number;
  kind: "activity" | "slot_purchase" | "time_purchase" | "transfer" | "manual";
  points: number;
  status: "active" | "cancelled";
  related_team: number | null;
  digit_position: number | null;
  transfer_id: string | null;
  entered_by: string;
  result: Record<string, unknown>;
  created_at: string;
  cancelled_by: string | null;
  cancelled_at: string | null;
}

function createFakeTransfersTx(options?: {
  movements?: FakeTransferMovement[];
}): {
  tx: TxClient;
  lockOrder: number[];
  movements: FakeTransferMovement[];
} {
  const teams = [
    { number: 1, name: "Team Alpha" },
    { number: 3, name: "Team Charlie" },
    { number: 5, name: "Team Echo" },
  ];
  const movements: FakeTransferMovement[] = [
    ...(options?.movements ?? [
      {
        id: 1,
        team_number: 3,
        kind: "activity",
        points: 62,
        status: "active",
        related_team: null,
        digit_position: null,
        transfer_id: null,
        entered_by: "Hamza",
        result: {},
        created_at: "2026-12-03T09:00:00Z",
        cancelled_by: null,
        cancelled_at: null,
      },
      {
        id: 2,
        team_number: 5,
        kind: "activity",
        points: 10,
        status: "active",
        related_team: null,
        digit_position: null,
        transfer_id: null,
        entered_by: "Hamza",
        result: {},
        created_at: "2026-12-03T09:00:00Z",
        cancelled_by: null,
        cancelled_at: null,
      },
    ]),
  ];
  const lockOrder: number[] = [];
  let nextId = movements.reduce((m, r) => Math.max(m, r.id), 0) + 1;

  const tx: TxClient = {
    async query<T>(text: string, values: unknown[] = []) {
      if (text.includes("FROM teams WHERE number = $1 FOR UPDATE")) {
        const teamNum = values[0] as number;
        lockOrder.push(teamNum);
        const found = teams.find((t) => t.number === teamNum);
        return { rows: (found ? [found] : []) as T[], rowCount: found ? 1 : 0 };
      }

      if (text.includes("FROM teams ORDER BY number ASC")) {
        return { rows: teams as T[], rowCount: teams.length };
      }

      if (text.includes("GROUP BY team_number")) {
        const totals = new Map<number, number>();
        for (const m of movements) {
          if (m.status === "active") {
            totals.set(m.team_number, (totals.get(m.team_number) ?? 0) + m.points);
          }
        }
        const rows = Array.from(totals.entries()).map(([team_number, balance]) => ({
          team_number,
          balance,
        }));
        return { rows: rows as T[], rowCount: rows.length };
      }

      if (text.includes("WHERE kind = 'transfer' AND transfer_id IS NOT NULL")) {
        const rows = movements
          .filter((m) => m.kind === "transfer" && m.transfer_id !== null)
          .sort((a, b) => b.id - a.id);
        return { rows: rows as T[], rowCount: rows.length };
      }

      if (text.includes("SUM(points)") && text.includes("WHERE team_number = $1")) {
        const teamNum = values[0] as number;
        const balance = movements
          .filter((m) => m.team_number === teamNum && m.status === "active")
          .reduce((acc, m) => acc + m.points, 0);
        return { rows: [{ balance }] as T[], rowCount: 1 };
      }

      if (text.includes("kind = 'transfer'") && text.includes("AND points < 0")) {
        const [buyer, seller, pos] = values as [number, number, number];
        const found = movements.filter(
          (m) =>
            m.kind === "transfer" &&
            m.status === "active" &&
            m.points < 0 &&
            m.team_number === buyer &&
            m.related_team === seller &&
            m.digit_position === pos,
        );
        return {
          rows: found.map((f) => ({ id: f.id })) as T[],
          rowCount: found.length,
        };
      }

      if (text.startsWith("INSERT INTO point_movements")) {
        const [
          teamNumber,
          points,
          resultJson,
          ,
          enteredBy,
          transferId,
          relatedTeam,
          digitPosition,
        ] = values as [
          number,
          number,
          string,
          string,
          string,
          string,
          number,
          number,
        ];
        const row: FakeTransferMovement = {
          id: nextId++,
          team_number: teamNumber,
          kind: "transfer",
          points,
          status: "active",
          related_team: relatedTeam,
          digit_position: digitPosition,
          transfer_id: transferId,
          entered_by: enteredBy,
          result: JSON.parse(resultJson) as Record<string, unknown>,
          created_at: "2026-12-03T11:00:00Z",
          cancelled_by: null,
          cancelled_at: null,
        };
        movements.push(row);
        return { rows: [{ id: row.id }] as T[], rowCount: 1 };
      }

      if (text.includes("FROM point_movements") && text.includes("WHERE id = $1")) {
        const found = movements.find((m) => m.id === values[0]);
        return {
          rows: (found
            ? [
                {
                  ...found,
                  activity_id: null,
                  label: null,
                  rule_snapshot: null,
                },
              ]
            : []) as T[],
          rowCount: found ? 1 : 0,
        };
      }

      if (text.includes("WHERE transfer_id = $1 FOR UPDATE")) {
        return { rows: [] as T[], rowCount: 2 };
      }

      if (
        text.startsWith("UPDATE point_movements") &&
        text.includes("WHERE transfer_id = $1")
      ) {
        const [transferId, organizer] = values as [string, string];
        const affected: Array<{ id: number; team_number: number }> = [];
        const targetRows = movements.filter(
          (m) => m.transfer_id === transferId && m.status === "active",
        );
        for (const m of targetRows) {
          m.status = "cancelled";
          m.cancelled_by = organizer;
          m.cancelled_at = "2026-12-03T11:15:00Z";
          affected.push({ id: m.id, team_number: m.team_number });
        }
        // Simulate Postgres deferred constraint trigger trg_pm_non_negative
        for (const { team_number } of affected) {
          const total = movements
            .filter((m) => m.team_number === team_number && m.status === "active")
            .reduce((acc, m) => acc + m.points, 0);
          if (total < 0) {
            throw {
              code: "23514",
              constraint: "trg_pm_non_negative",
              message: `Total negatif interdit pour l'equipe ${team_number} (total = ${total})`,
            };
          }
        }
        return { rows: affected as T[], rowCount: affected.length };
      }

      throw new Error(`Unexpected SQL in test: ${text}`);
    },
  };

  return { tx, lockOrder, movements };
}

const DEFAULT_CFG = {
  enabled: true,
  minAmount: 1,
  digitPositions: [1, 2, 3, 4],
  requireDigitVerified: true,
};

describe("transfers state, validation, duplicate warning, and paired cancellation", () => {
  it("refuses disabled transfers, self-transfers, invalid amount/position, unverified digits, and insufficient balance", async () => {
    const { tx } = createFakeTransfersTx();

    await expect(
      createTransferInTx(tx, {
        ...DEFAULT_CFG,
        enabled: false,
        buyerTeam: 3,
        sellerTeam: 5,
        amount: 20,
        digitPosition: 2,
        digitVerified: true,
        organizerName: "Hamza",
      }),
    ).rejects.toMatchObject({ code: "TRANSFERS_DISABLED", status: 409 });

    await expect(
      createTransferInTx(tx, {
        ...DEFAULT_CFG,
        buyerTeam: 3,
        sellerTeam: 3,
        amount: 20,
        digitPosition: 2,
        digitVerified: true,
        organizerName: "Hamza",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION", status: 400 });

    for (const badAmount of [0, -5, 12.5]) {
      await expect(
        createTransferInTx(tx, {
          ...DEFAULT_CFG,
          buyerTeam: 3,
          sellerTeam: 5,
          amount: badAmount,
          digitPosition: 2,
          digitVerified: true,
          organizerName: "Hamza",
        }),
      ).rejects.toMatchObject({ code: "VALIDATION", status: 400 });
    }

    await expect(
      createTransferInTx(tx, {
        ...DEFAULT_CFG,
        buyerTeam: 3,
        sellerTeam: 5,
        amount: 20,
        digitPosition: 5,
        digitVerified: true,
        organizerName: "Hamza",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION", status: 400 });

    await expect(
      createTransferInTx(tx, {
        ...DEFAULT_CFG,
        buyerTeam: 3,
        sellerTeam: 5,
        amount: 20,
        digitPosition: 2,
        digitVerified: false,
        organizerName: "Hamza",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION", status: 400 });

    await expect(
      createTransferInTx(tx, {
        ...DEFAULT_CFG,
        buyerTeam: 3,
        sellerTeam: 5,
        amount: 100,
        digitPosition: 2,
        digitVerified: true,
        organizerName: "Hamza",
      }),
    ).rejects.toThrow(/62 HP available/);
  });

  it("locks teams in ascending order, creates paired debit/credit rows sharing transfer_id, and warns on duplicate digit exchange", async () => {
    const { tx, lockOrder, movements } = createFakeTransfersTx();

    const first = await createTransferInTx(tx, {
      ...DEFAULT_CFG,
      buyerTeam: 5, // higher number first to verify lock ordering
      sellerTeam: 3,
      amount: 5,
      digitPosition: 2,
      digitVerified: true,
      organizerName: "Hamza",
    });

    // Teams 3 then 5 locked regardless of buyer/seller parameter order
    expect(lockOrder.slice(0, 2)).toEqual([3, 5]);
    expect(first.created).toBe(true);
    expect(first.duplicateWarning).toBe(false);
    expect(first.transfer).not.toBeNull();

    const transferRows = movements.filter(
      (m) => m.transfer_id === first.transfer!.transferId,
    );
    expect(transferRows).toHaveLength(2);
    expect(transferRows[0].points).toBe(-5);
    expect(transferRows[0].related_team).toBe(3);
    expect(transferRows[1].points).toBe(5);
    expect(transferRows[1].related_team).toBe(5);

    // Repeating same (buyer=5, seller=3, digit=2) without confirmDuplicate returns warning
    const dupPreview = await createTransferInTx(tx, {
      ...DEFAULT_CFG,
      buyerTeam: 5,
      sellerTeam: 3,
      amount: 3,
      digitPosition: 2,
      digitVerified: true,
      organizerName: "Hamza",
    });
    expect(dupPreview).toEqual({
      created: false,
      duplicateWarning: true,
      transfer: null,
    });

    // With explicit confirmDuplicate=true, it succeeds
    const dupConfirmed = await createTransferInTx(tx, {
      ...DEFAULT_CFG,
      buyerTeam: 5,
      sellerTeam: 3,
      amount: 3,
      digitPosition: 2,
      digitVerified: true,
      organizerName: "Hamza",
      confirmDuplicate: true,
    });
    expect(dupConfirmed.created).toBe(true);
    expect(dupConfirmed.duplicateWarning).toBe(true);

    const snapshot = await loadTransfersSnapshotInTx(tx, DEFAULT_CFG);
    expect(snapshot.transfers).toHaveLength(2);
  });

  it("cancels both paired rows and rejects cancellation if seller already spent the received HP", async () => {
    const { tx, movements } = createFakeTransfersTx();

    const res = await createTransferInTx(tx, {
      ...DEFAULT_CFG,
      buyerTeam: 3,
      sellerTeam: 5,
      amount: 20,
      digitPosition: 2,
      digitVerified: true,
      organizerName: "Hamza",
    });

    // Clean cancellation succeeds for both rows
    const cancelOk = await cancelMovementInTx(tx, {
      movementId: res.transfer!.buyerMovementId,
      organizerName: "Sonia",
    });
    expect(cancelOk.cancelledIds).toEqual([
      res.transfer!.buyerMovementId,
      res.transfer!.sellerMovementId,
    ]);

    // Second transfer where seller 5 spends 45 HP -> seller balance becomes (10 + 40 - 45 = 5)
    const t2 = await createTransferInTx(tx, {
      ...DEFAULT_CFG,
      buyerTeam: 3,
      sellerTeam: 5,
      amount: 40,
      digitPosition: 1,
      digitVerified: true,
      organizerName: "Hamza",
    });
    movements.push({
      id: 99,
      team_number: 5,
      kind: "slot_purchase",
      points: -45,
      status: "active",
      related_team: null,
      digit_position: null,
      transfer_id: null,
      entered_by: "Hamza",
      result: { slotNumber: 1 },
      created_at: "2026-12-03T11:05:00Z",
      cancelled_by: null,
      cancelled_at: null,
    });

    // Cancelling t2 would leave seller 5 at -35 HP -> deferred trigger rejects
    try {
      await cancelMovementInTx(tx, {
        movementId: t2.transfer!.buyerMovementId,
        organizerName: "Sonia",
      });
      throw new Error("Expected cancellation to fail");
    } catch (err) {
      const mapped = mapPgError(err);
      expect(mapped).toBeInstanceOf(MovementError);
      expect(mapped.code).toBe("NEGATIVE_TOTAL");
      expect(mapped.status).toBe(409);
      expect(mapped.message).toBe(NEGATIVE_TOTAL_MESSAGE);
    }
  });

  it("formats transfer titles in English for team history", () => {
    expect(
      formatMovementDisplayTitle("transfer", "Echange de HP", {
        role: "buyer",
        relatedTeamNumber: 5,
        relatedTeamName: "Team Echo",
        digitPosition: 2,
      }),
    ).toBe("Exchange with team 5 (Team Echo), digit 2");
  });
});
