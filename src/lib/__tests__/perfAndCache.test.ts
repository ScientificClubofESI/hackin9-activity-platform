import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadCheckinSnapshotFast } from "@/lib/activities/checkinState";
import { loadCounterSnapshotFast } from "@/lib/activities/counterState";
import {
  getCachedOrganizers,
  invalidateOrganizersCache,
  verifyOrganizerCached,
} from "@/lib/activities/organizersCache";
import {
  invalidateScoreCaches,
  rankingReadCache,
  ShortTtlCache,
  teamHistoryReadCache,
  teamLedgerReadCache,
} from "@/lib/cache/serverCache";

const mockPgQuery = vi.fn();

vi.mock("@/lib/db/pg", () => ({
  withPgQuery: async (
    fn: (client: { query: typeof mockPgQuery }) => Promise<unknown>,
  ) => fn({ query: mockPgQuery }),
}));

describe("Server caches and fast single-CTE queries", () => {
  beforeEach(() => {
    mockPgQuery.mockReset();
    invalidateOrganizersCache();
    invalidateScoreCaches();
  });

  it("expires ShortTtlCache entries after TTL and clears targets on score invalidation", () => {
    const cache = new ShortTtlCache<string>("test-ttl", 500);
    cache.set("k", "val", 500, 1_000);
    expect(cache.get("k", 1_200)).toBe("val");
    expect(cache.get("k", 1_500)).toBeUndefined();

    rankingReadCache.set("all", { standings: [] });
    teamHistoryReadCache.set("1:0:0", { total: 100 });
    teamHistoryReadCache.set("2:0:0", { total: 200 });
    teamLedgerReadCache.set("1", { total: 100 });
    teamLedgerReadCache.set("2", { total: 200 });

    invalidateScoreCaches([1]);

    expect(rankingReadCache.get("all")).toBeUndefined();
    expect(teamHistoryReadCache.get("1:0:0")).toBeUndefined();
    expect(teamLedgerReadCache.get("1")).toBeUndefined();
    expect(teamHistoryReadCache.get("2:0:0")).toEqual({ total: 200 });
    expect(teamLedgerReadCache.get("2")).toEqual({ total: 200 });
  });

  it("caches organizer list in memory and reloads after invalidateOrganizersCache()", async () => {
    mockPgQuery
      .mockResolvedValueOnce({ rows: [{ name: "Amine" }, { name: "Sarah" }] })
      .mockResolvedValueOnce({ rows: [{ name: "Amine" }, { name: "Sarah" }, { name: "Lina" }] });

    const first = await getCachedOrganizers();
    const second = await getCachedOrganizers();
    expect(first).toEqual(["Amine", "Sarah"]);
    expect(second).toEqual(["Amine", "Sarah"]);
    expect(mockPgQuery).toHaveBeenCalledTimes(1);

    await expect(verifyOrganizerCached("Sarah")).resolves.toBe("Sarah");
    expect(mockPgQuery).toHaveBeenCalledTimes(1);

    invalidateOrganizersCache();
    await expect(verifyOrganizerCached("Lina")).resolves.toBe("Lina");
    expect(mockPgQuery).toHaveBeenCalledTimes(2);
  });

  it("builds check-in and counter snapshots from single-CTE query results", async () => {
    const checkinQuery = vi.fn().mockResolvedValue({
      rows: [
        {
          activity: {
            id: "on_time_checkin",
            name: "On-time Check-in",
            rule_type: "member_validation",
            params: {
              participation_points: 20,
              min_validated_members: 1,
              completion_bonus: { top_n: 3, points: 10 },
              absence_points: 0,
            },
            min_points: 0,
            max_points: 30,
            status: "open",
            finished_at: null,
          },
          teams: [{ number: 1, name: "Alpha" }],
          members: [
            { id: 101, team_number: 1, name: "Alice" },
            { id: 102, team_number: 1, name: "Bob" },
          ],
          validations: [
            {
              id: 501,
              team_number: 1,
              member_id: 101,
              validated_at: "2026-12-03T08:00:00.000Z",
              validated_by: "Amine",
              cancelled: false,
            },
          ],
        },
      ],
    });

    const snap = await loadCheckinSnapshotFast(
      { query: checkinQuery },
      "on_time_checkin",
    );
    expect(checkinQuery).toHaveBeenCalledTimes(1);
    expect(snap.standings).toHaveLength(1);
    expect(snap.standings[0].validatedCount).toBe(1);
    expect(snap.standings[0].points).toBe(20);

    const counterQuery = vi.fn().mockResolvedValue({
      rows: [
        {
          activity: {
            id: "secret_card",
            name: "Secret Card",
            rule_type: "capped_counter",
            params: {
              points_per_unit: 20,
              unit_label: "digit",
              max_units: 4,
              cap_points: 60,
              floor_points: 0,
            },
            min_points: 0,
            max_points: 60,
            status: "open",
            finished_at: null,
          },
          teams: [{ number: 1, name: "Alpha" }],
          movements: [
            { id: 10, team_number: 1, points: 60, result: { digits: 4 } },
          ],
          totals: [{ team_number: 1, total: 80 }],
        },
      ],
    });

    const counterSnap = await loadCounterSnapshotFast(
      { query: counterQuery },
      "secret_card",
    );
    expect(counterQuery).toHaveBeenCalledTimes(1);
    expect(counterSnap.rows[0].points).toBe(60);
    expect(counterSnap.rows[0].activityCapped).toBe(true);
    expect(counterSnap.rows[0].totalHp).toBe(80);
  });
});
