import "server-only";
import { z } from "zod";
import { requireOrganizerInTx } from "@/lib/activities/requireOrganizer";
import { getConfig } from "@/lib/config/loader";
import { withPgTransaction } from "@/lib/db/pg";
import { MovementError, mapPgError } from "@/lib/movements";
import { broadcastRealtimeEvent } from "@/lib/supabase/realtime";
import {
  closeSlotPurchasesInTx,
  closeTimePurchasesInTx,
  drawRemainingSlotsInTx,
  loadPurchasesSnapshotInTx,
  purchaseExtraTimeInTx,
  purchaseSlotInTx,
  type ExtraTimePurchaseResult,
  type PurchasesSnapshot,
  type SlotDrawResult,
  type SlotPurchaseResult,
} from "./purchasesState";

const slotPurchaseSchema = z.object({
  teamNumber: z.number().int().positive(),
  slotNumber: z.number().int().positive(),
  organizer: z.string().trim().min(1, "Organizer is required."),
});

const organizerOnlySchema = z.object({
  organizer: z.string().trim().min(1, "Organizer is required."),
});

const extraTimePurchaseSchema = z.object({
  teamNumber: z.number().int().positive(),
  tierSeconds: z.number().int().positive(),
  organizer: z.string().trim().min(1, "Organizer is required."),
});

function getConfiguredSlotPrice(): number {
  return getConfig().offers.presentation_slot.price;
}

export async function getPurchasesSnapshot(): Promise<PurchasesSnapshot> {
  const slotPrice = getConfiguredSlotPrice();
  try {
    return await withPgTransaction((client) =>
      loadPurchasesSnapshotInTx(client, slotPrice),
    );
  } catch (err) {
    throw mapPgError(err);
  }
}

export async function purchaseSlot(
  teamNumber: number,
  slotNumber: number,
  organizer: string,
): Promise<{ purchase: SlotPurchaseResult; snapshot: PurchasesSnapshot }> {
  const parsed = slotPurchaseSchema.safeParse({
    teamNumber,
    slotNumber,
    organizer,
  });
  if (!parsed.success) {
    throw new MovementError(
      "VALIDATION",
      400,
      parsed.error.issues.map((i) => i.message).join("; "),
    );
  }

  const slotPrice = getConfiguredSlotPrice();
  try {
    const result = await withPgTransaction(async (client) => {
      const organizerName = await requireOrganizerInTx(
        client,
        parsed.data.organizer,
      );
      const purchase = await purchaseSlotInTx(client, {
        teamNumber: parsed.data.teamNumber,
        slotNumber: parsed.data.slotNumber,
        slotPrice,
        organizerName,
      });
      const snapshot = await loadPurchasesSnapshotInTx(client, slotPrice);
      return { purchase, snapshot };
    });

    await broadcastRealtimeEvent("ranking_updated", {
      kind: "slot_purchase",
      teamNumber: parsed.data.teamNumber,
    });
    return result;
  } catch (err) {
    throw mapPgError(err);
  }
}

export async function closeSlotPurchases(
  organizer: string,
): Promise<{ snapshot: PurchasesSnapshot }> {
  const parsed = organizerOnlySchema.safeParse({ organizer });
  if (!parsed.success) {
    throw new MovementError(
      "VALIDATION",
      400,
      parsed.error.issues.map((i) => i.message).join("; "),
    );
  }

  const slotPrice = getConfiguredSlotPrice();
  try {
    const snapshot = await withPgTransaction(async (client) => {
      await requireOrganizerInTx(client, parsed.data.organizer);
      await closeSlotPurchasesInTx(client);
      return loadPurchasesSnapshotInTx(client, slotPrice);
    });

    await broadcastRealtimeEvent("ranking_updated", {
      kind: "slot_purchases_closed",
    });
    return { snapshot };
  } catch (err) {
    throw mapPgError(err);
  }
}

export async function drawRemainingSlots(
  organizer: string,
): Promise<{ draw: SlotDrawResult; snapshot: PurchasesSnapshot }> {
  const parsed = organizerOnlySchema.safeParse({ organizer });
  if (!parsed.success) {
    throw new MovementError(
      "VALIDATION",
      400,
      parsed.error.issues.map((i) => i.message).join("; "),
    );
  }

  const slotPrice = getConfiguredSlotPrice();
  try {
    const result = await withPgTransaction(async (client) => {
      await requireOrganizerInTx(client, parsed.data.organizer);
      const draw = await drawRemainingSlotsInTx(client);
      const snapshot = await loadPurchasesSnapshotInTx(client, slotPrice);
      return { draw, snapshot };
    });

    await broadcastRealtimeEvent("ranking_updated", {
      kind: "slot_draw",
    });
    return result;
  } catch (err) {
    throw mapPgError(err);
  }
}

export async function purchaseExtraTime(
  teamNumber: number,
  tierSeconds: number,
  organizer: string,
): Promise<{ purchase: ExtraTimePurchaseResult; snapshot: PurchasesSnapshot }> {
  const parsed = extraTimePurchaseSchema.safeParse({
    teamNumber,
    tierSeconds,
    organizer,
  });
  if (!parsed.success) {
    throw new MovementError(
      "VALIDATION",
      400,
      parsed.error.issues.map((i) => i.message).join("; "),
    );
  }

  const slotPrice = getConfiguredSlotPrice();
  try {
    const result = await withPgTransaction(async (client) => {
      const organizerName = await requireOrganizerInTx(
        client,
        parsed.data.organizer,
      );
      const purchase = await purchaseExtraTimeInTx(client, {
        teamNumber: parsed.data.teamNumber,
        tierSeconds: parsed.data.tierSeconds,
        organizerName,
      });
      const snapshot = await loadPurchasesSnapshotInTx(client, slotPrice);
      return { purchase, snapshot };
    });

    await broadcastRealtimeEvent("ranking_updated", {
      kind: "time_purchase",
      teamNumber: parsed.data.teamNumber,
    });
    return result;
  } catch (err) {
    throw mapPgError(err);
  }
}

export async function closeTimePurchases(
  organizer: string,
): Promise<{ snapshot: PurchasesSnapshot }> {
  const parsed = organizerOnlySchema.safeParse({ organizer });
  if (!parsed.success) {
    throw new MovementError(
      "VALIDATION",
      400,
      parsed.error.issues.map((i) => i.message).join("; "),
    );
  }

  const slotPrice = getConfiguredSlotPrice();
  try {
    const snapshot = await withPgTransaction(async (client) => {
      await requireOrganizerInTx(client, parsed.data.organizer);
      await closeTimePurchasesInTx(client);
      return loadPurchasesSnapshotInTx(client, slotPrice);
    });

    await broadcastRealtimeEvent("ranking_updated", {
      kind: "time_purchases_closed",
    });
    return { snapshot };
  } catch (err) {
    throw mapPgError(err);
  }
}
