import { describe, expect, it } from "vitest";
import {
  cancelMovementInTx,
  correctMovementInTx,
  type LockedMovementRow,
  type TxClient,
} from "@/lib/movements/cancellations";
import {
  DUPLICATE_ACTIVITY_MESSAGE,
  MovementError,
  NEGATIVE_TOTAL_MESSAGE,
  mapPgError,
} from "@/lib/movements/errors";
import { buildRuleSnapshot } from "@/lib/movements/snapshot";

describe("movements pure logic", () => {
  describe("mapPgError", () => {
    it("maps deferred negative total check_violation to clear English message", () => {
      const err = mapPgError({
        code: "23514",
        message: "Total negatif interdit pour l'equipe 1 (total = -5)",
      });
      expect(err).toBeInstanceOf(MovementError);
      expect(err.code).toBe("NEGATIVE_TOTAL");
      expect(err.status).toBe(409);
      expect(err.message).toBe(NEGATIVE_TOTAL_MESSAGE);
    });

    it("maps unique constraint uq_pm_one_per_activity to DUPLICATE_ACTIVITY", () => {
      const err = mapPgError({
        code: "23505",
        constraint: "uq_pm_one_per_activity",
        message: 'duplicate key value violates unique constraint "uq_pm_one_per_activity"',
      });
      expect(err.code).toBe("DUPLICATE_ACTIVITY");
      expect(err.status).toBe(409);
      expect(err.message).toBe(DUPLICATE_ACTIVITY_MESSAGE);
    });

    it("maps unique constraint uq_pm_one_slot_purchase", () => {
      const err = mapPgError({
        code: "23505",
        constraint: "uq_pm_one_slot_purchase",
      });
      expect(err.code).toBe("DUPLICATE_SLOT_PURCHASE");
      expect(err.status).toBe(409);
    });

    it("maps foreign key violation (23503) to 404", () => {
      const err = mapPgError({ code: "23503" });
      expect(err.code).toBe("NOT_FOUND");
      expect(err.status).toBe(404);
    });
  });

  describe("buildRuleSnapshot", () => {
    it("creates a cloned immutable snapshot of rule_type and params", () => {
      const originalParams = {
        points_per_letter: 1,
        points_per_word: 3,
        floor_points: 5,
        cap_points: 20,
        absence_points: 0,
      };
      const snapshot = buildRuleSnapshot("letters_words_counter", originalParams);
      originalParams.cap_points = 999;

      expect(snapshot.rule_type).toBe("letters_words_counter");
      expect(snapshot.params.cap_points).toBe(20);
    });
  });

  describe("cancelMovementInTx", () => {
    it("cancels a single non-transfer movement", async () => {
      const calls: Array<{ text: string; values?: unknown[] }> = [];
      const row: LockedMovementRow = {
        id: 10,
        team_number: 2,
        kind: "activity",
        points: 15,
        activity_id: "find_the_word",
        label: null,
        result: { played: true },
        rule_snapshot: { rule_type: "letters_words_counter" },
        entered_by: "Hamza",
        transfer_id: null,
        related_team: null,
        digit_position: null,
        status: "active",
      };

      const tx: TxClient = {
        async query<T>(text: string, values?: unknown[]) {
          calls.push({ text, values });
          if (text.includes("FROM point_movements")) {
            return { rows: [row as unknown as T], rowCount: 1 };
          }
          return {
            rows: [{ id: 10, team_number: 2 } as unknown as T],
            rowCount: 1,
          };
        },
      };

      const res = await cancelMovementInTx(tx, {
        movementId: 10,
        organizerName: "Sonia",
      });

      expect(res.cancelledIds).toEqual([10]);
      expect(res.affectedTeams).toEqual([2]);
      expect(res.transferId).toBeNull();
      expect(calls[1].text).toContain("WHERE id = $1 AND status = 'active'");
      expect(calls[1].values).toEqual([10, "Sonia"]);
    });

    it("cancels BOTH paired rows sharing transfer_id when one transfer side is cancelled", async () => {
      const transferId = "11111111-1111-4111-8111-111111111111";
      const calls: Array<{ text: string; values?: unknown[] }> = [];
      const row: LockedMovementRow = {
        id: 21,
        team_number: 1,
        kind: "transfer",
        points: -10,
        activity_id: null,
        label: null,
        result: {},
        rule_snapshot: null,
        entered_by: "Karim",
        transfer_id: transferId,
        related_team: 4,
        digit_position: 2,
        status: "active",
      };

      const tx: TxClient = {
        async query<T>(text: string, values?: unknown[]) {
          calls.push({ text, values });
          if (text.includes("FROM point_movements\n     WHERE id = $1")) {
            return { rows: [row as unknown as T], rowCount: 1 };
          }
          if (text.includes("WHERE transfer_id = $1 FOR UPDATE")) {
            return { rows: [], rowCount: 2 };
          }
          return {
            rows: [
              { id: 21, team_number: 1 } as unknown as T,
              { id: 22, team_number: 4 } as unknown as T,
            ],
            rowCount: 2,
          };
        },
      };

      const res = await cancelMovementInTx(tx, {
        movementId: 21,
        organizerName: "Hamza",
      });

      expect(res.cancelledIds).toEqual([21, 22]);
      expect(res.affectedTeams).toEqual([1, 4]);
      expect(res.transferId).toBe(transferId);
      expect(calls[2].text).toContain("WHERE transfer_id = $1 AND status = 'active'");
      expect(calls[2].values).toEqual([transferId, "Hamza"]);
    });

    it("throws ALREADY_CANCELLED when movement is already cancelled", async () => {
      const tx: TxClient = {
        async query<T>() {
          return {
            rows: [{ id: 5, status: "cancelled" } as unknown as T],
            rowCount: 1,
          };
        },
      };

      await expect(
        cancelMovementInTx(tx, { movementId: 5, organizerName: "Hamza" }),
      ).rejects.toMatchObject({ code: "ALREADY_CANCELLED", status: 409 });
    });
  });

  describe("correctMovementInTx", () => {
    it("cancels the old row and inserts a replacement referencing replaces_id", async () => {
      const calls: Array<{ text: string; values?: unknown[] }> = [];
      const row: LockedMovementRow = {
        id: 30,
        team_number: 3,
        kind: "activity",
        points: 18,
        activity_id: "find_the_word",
        label: null,
        result: { played: true, lettersCount: 9, validWordsCount: 3 },
        rule_snapshot: { rule_type: "letters_words_counter" },
        entered_by: "Hamza",
        transfer_id: null,
        related_team: null,
        digit_position: null,
        status: "active",
      };

      const tx: TxClient = {
        async query<T>(text: string, values?: unknown[]) {
          calls.push({ text, values });
          if (text.includes("SELECT id, team_number")) {
            return { rows: [row as unknown as T], rowCount: 1 };
          }
          if (text.includes("UPDATE point_movements")) {
            return { rows: [], rowCount: 1 };
          }
          return { rows: [{ id: 31 } as unknown as T], rowCount: 1 };
        },
      };

      const res = await correctMovementInTx(tx, {
        movementId: 30,
        newPoints: 12,
        organizerName: "Sonia",
      });

      expect(res).toEqual({
        cancelledId: 30,
        replacementId: 31,
        teamNumber: 3,
      });
      expect(calls[1].text).toContain("SET status = 'cancelled'");
      expect(calls[2].text).toContain("replaces_id");
      expect(calls[2].values?.[2]).toBe(12);
      expect(calls[2].values?.[8]).toBe(30);
    });

    it("rejects zero replacement points or correcting a transfer", async () => {
      const transferRow: LockedMovementRow = {
        id: 40,
        team_number: 1,
        kind: "transfer",
        points: -5,
        activity_id: null,
        label: null,
        result: {},
        rule_snapshot: null,
        entered_by: "Hamza",
        transfer_id: "11111111-1111-4111-8111-111111111111",
        related_team: 2,
        digit_position: 1,
        status: "active",
      };

      const tx: TxClient = {
        async query<T>() {
          return { rows: [transferRow as unknown as T], rowCount: 1 };
        },
      };

      await expect(
        correctMovementInTx(tx, {
          movementId: 40,
          newPoints: 0,
          organizerName: "Hamza",
        }),
      ).rejects.toMatchObject({ code: "VALIDATION", status: 400 });

      await expect(
        correctMovementInTx(tx, {
          movementId: 40,
          newPoints: 10,
          organizerName: "Hamza",
        }),
      ).rejects.toMatchObject({ code: "VALIDATION", status: 400 });
    });
  });
});
