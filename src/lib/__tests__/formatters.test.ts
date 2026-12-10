import { describe, expect, it } from "vitest";
import { PRODUCT_NAME } from "@/lib/brand";
import {
  formatAlgiersTime,
  formatDefaultTeamName,
  formatTeamLabel,
  isDefaultTeamName,
} from "@/lib/formatters";

describe("brand and team formatters", () => {
  it("exports HackPoints as the single product name", () => {
    expect(PRODUCT_NAME).toBe("HackPoints");
  });

  it("formats default placeholder labels and detects unnamed teams cleanly", () => {
    expect(formatDefaultTeamName(1)).toBe("Team 1");
    expect(formatDefaultTeamName(3, "Equipe {number}")).toBe("Equipe 3");

    expect(isDefaultTeamName({ number: 1, name: "Team 1" })).toBe(true);
    expect(isDefaultTeamName({ number: 1, name: "  Team 1  " })).toBe(true);
    expect(isDefaultTeamName({ number: 1, name: "Team Alpha" })).toBe(false);
    expect(
      isDefaultTeamName({ number: 2, name: "Equipe 2" }, "Equipe {number}"),
    ).toBe(true);
  });

  it("formats team labels as 'Team N' while unnamed and 'number · name' once named", () => {
    expect(formatTeamLabel(1, "Team 1")).toBe("Team 1");
    expect(formatTeamLabel(1, "   ")).toBe("Team 1");
    expect(formatTeamLabel(1, "Team Alpha")).toBe("1 · Team Alpha");
    expect(formatTeamLabel(8, "Team Hotel")).toBe("8 · Team Hotel");
    expect(formatTeamLabel(11, "Team 11")).toBe("Team 11");
    expect(formatTeamLabel(11, "Team Kilo")).toBe("11 · Team Kilo");
    expect(formatTeamLabel(2, "فريق النور")).toBe("2 · فريق النور");
    expect(formatTeamLabel(4, "Equipe 4", "Equipe {number}")).toBe("Equipe 4");
  });

  it("formats ISO timestamps in Africa/Algiers (UTC+1) as HH:MM:SS", () => {
    expect(formatAlgiersTime("2026-12-03T08:12:40.000Z")).toBe("09:12:40");
    expect(formatAlgiersTime("2026-12-03T23:05:09.000Z")).toBe("00:05:09");
    expect(formatAlgiersTime(null)).toBe("—");
  });
});
