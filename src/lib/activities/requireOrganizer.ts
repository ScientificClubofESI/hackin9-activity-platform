import type { TxClient } from "@/lib/movements/cancellations";
import { MovementError } from "@/lib/movements/errors";

export async function requireOrganizerInTx(
  tx: TxClient,
  organizerName: string,
): Promise<string> {
  const res = await tx.query<{ name: string }>(
    `SELECT name FROM organizers WHERE name = $1 LIMIT 1`,
    [organizerName],
  );
  if (!res.rows[0]) {
    throw new MovementError(
      "INVALID_ORGANIZER",
      400,
      `Unknown organizer "${organizerName}". Select a valid organizer in the top bar.`,
    );
  }
  return res.rows[0].name;
}
