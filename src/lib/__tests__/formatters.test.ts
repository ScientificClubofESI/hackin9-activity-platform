import { describe, expect, it } from "vitest";
import { PRODUCT_NAME } from "@/lib/brand";
import { formatTeamLabel } from "@/lib/formatters";

describe("brand and team formatters", () => {
  it("exports HackPoints as the single product name", () => {
    expect(PRODUCT_NAME).toBe("HackPoints");
  });

  it("formats team labels as 'number · name' without lowercase prefix or em dash", () => {
    expect(formatTeamLabel(1, "Team Alpha")).toBe("1 · Team Alpha");
    expect(formatTeamLabel(8, "Team Hotel")).toBe("8 · Team Hotel");
  });
});
