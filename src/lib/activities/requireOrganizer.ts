import { ShortTtlCache } from "@/lib/cache/serverCache";
import type { TxClient } from "@/lib/movements/cancellations";
import { MovementError } from "@/lib/movements/errors";

const txOrgCache = new ShortTtlCache<string[]>("organizers", 60_000);

export async function requireOrganizerInTx(
  tx: TxClient,
  organizerName: string,
): Promise<string> {
  const trimmed = organizerName.trim();
  const cached = txOrgCache.get("all");
  if (cached?.includes(trimmed)) {
    return trimmed;
  }

  const allRes = await tx.query<{ name: string }>(
    `SELECT name FROM organizers ORDER BY name ASC`,
  );
  if (allRes.rows.length > 0) {
    const names = allRes.rows.map((r) => r.name);
    txOrgCache.set("all", names);
    if (names.includes(trimmed)) {
      return trimmed;
    }
    throw new MovementError(
      "INVALID_ORGANIZER",
      400,
      `Unknown organizer "${organizerName}". Select a valid organizer in the top bar.`,
    );
  }

  const singleRes = await tx.query<{ name: string }>(
    `SELECT name FROM organizers WHERE name = $1 LIMIT 1`,
    [trimmed],
  );
  if (!singleRes.rows[0]) {
    throw new MovementError(
      "INVALID_ORGANIZER",
      400,
      `Unknown organizer "${organizerName}". Select a valid organizer in the top bar.`,
    );
  }
  return singleRes.rows[0].name;
}
