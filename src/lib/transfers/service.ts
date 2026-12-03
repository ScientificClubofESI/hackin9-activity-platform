import "server-only";
import { z } from "zod";
import { verifyOrganizerCached } from "@/lib/activities/organizersCache";
import { invalidateScoreCaches } from "@/lib/cache/serverCache";
import { getConfig } from "@/lib/config/loader";
import { withPgQuery, withPgTransaction } from "@/lib/db/pg";
import { MovementError, mapPgError } from "@/lib/movements";
import { broadcastRealtimeEvent } from "@/lib/supabase/realtime";
import {
  createTransferInTx,
  loadTransfersSnapshotFast,
  loadTransfersSnapshotInTx,
  type CreateTransferOutcome,
  type TransfersConfigSummary,
  type TransfersSnapshot,
} from "./transfersState";

function getTransfersConfigSummary(): TransfersConfigSummary {
  const transfers = getConfig().offers.transfers;
  return {
    enabled: transfers.enabled,
    minAmount: transfers.min_amount,
    digitPositions: transfers.secret_card_digit_positions,
    requireDigitVerified: transfers.require_digit_verified,
  };
}

const createTransferSchema = z.object({
  buyerTeam: z.number().int().positive(),
  sellerTeam: z.number().int().positive(),
  amount: z.number().int(),
  digitPosition: z.number().int(),
  digitVerified: z.boolean(),
  organizer: z.string().trim().min(1, "Organizer is required."),
  confirmDuplicate: z.boolean().optional(),
});

export async function getTransfersSnapshot(): Promise<TransfersSnapshot> {
  const cfg = getTransfersConfigSummary();
  try {
    return await withPgQuery((db) => loadTransfersSnapshotFast(db, cfg));
  } catch (err) {
    throw mapPgError(err);
  }
}

export async function createTransfer(input: {
  buyerTeam: number;
  sellerTeam: number;
  amount: number;
  digitPosition: number;
  digitVerified: boolean;
  organizer: string;
  confirmDuplicate?: boolean;
}): Promise<CreateTransferOutcome & { snapshot: TransfersSnapshot }> {
  const parsed = createTransferSchema.safeParse(input);
  if (!parsed.success) {
    throw new MovementError(
      "VALIDATION",
      400,
      parsed.error.issues.map((i) => i.message).join("; "),
    );
  }

  const cfg = getTransfersConfigSummary();
  try {
    const organizerName = await verifyOrganizerCached(parsed.data.organizer);
    const result = await withPgTransaction(async (client) => {
      const outcome = await createTransferInTx(client, {
        ...cfg,
        buyerTeam: parsed.data.buyerTeam,
        sellerTeam: parsed.data.sellerTeam,
        amount: parsed.data.amount,
        digitPosition: parsed.data.digitPosition,
        digitVerified: parsed.data.digitVerified,
        organizerName,
        confirmDuplicate: parsed.data.confirmDuplicate,
      });
      const snapshot = await loadTransfersSnapshotInTx(client, cfg);
      return { ...outcome, snapshot };
    });

    if (result.created) {
      invalidateScoreCaches([parsed.data.buyerTeam, parsed.data.sellerTeam]);
      void broadcastRealtimeEvent("ranking_updated", {
        kind: "transfer",
        buyerTeam: parsed.data.buyerTeam,
        sellerTeam: parsed.data.sellerTeam,
      });
    }

    return result;
  } catch (err) {
    throw mapPgError(err);
  }
}
