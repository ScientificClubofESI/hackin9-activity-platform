import { describe, expect, it } from "vitest";
import { PRODUCT_NAME } from "@/lib/brand";
import { formatAlgiersTime, formatTeamLabel } from "@/lib/formatters";

describe("brand and team formatters", () => {
  it("exports HackPoints as the single product name", () => {
    expect(PRODUCT_NAME).toBe("HackPoints");
  });

  it("formats team labels as 'number · name' without lowercase prefix or em dash", () => {
    expect(formatTeamLabel(1, "Team Alpha")).toBe("1 · Team Alpha");
    expect(formatTeamLabel(8, "Team Hotel")).toBe("8 · Team Hotel");
  });

  it("formats ISO timestamps in Africa/Algiers (UTC+1) as HH:MM:SS", () => {
    expect(formatAlgiersTime("2026-12-03T08:12:40.000Z")).toBe("09:12:40");
    expect(formatAlgiersTime("2026-12-03T23:05:09.000Z")).toBe("00:05:09");
    expect(formatAlgiersTime(null)).toBe("—");
  });
});
