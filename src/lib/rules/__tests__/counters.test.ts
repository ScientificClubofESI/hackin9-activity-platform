import { describe, expect, it } from "vitest";
import { computeLettersWords } from "../lettersWordsCounter";
import {
  boundsCappedCounter,
  computeCappedCounter,
  computeTargetedCounter,
} from "../cappedCounter";
import { formatCappedCounterScale } from "../format";

describe("computeLettersWords", () => {
  const params = {
    points_per_letter: 1,
    points_per_word: 3,
    floor_points: 5,
    cap_points: 20,
    absence_points: 0,
  };

  it("applies the floor when 0 letters and empty words are entered", () => {
    const res = computeLettersWords(params, { letters: 0, words: [] });
    expect(res.rawPoints).toBe(0);
    expect(res.points).toBe(5);
    expect(res.floorApplied).toBe(true);
    expect(res.capApplied).toBe(false);
    expect(res.detailText).toContain("floor applied -> 5");
  });

  it("ignores invalid words and blank text entries", () => {
    const res = computeLettersWords(params, {
      letters: 2,
      words: [
        { text: "CODE", valid: true },
        { text: "INVALID", valid: false },
        { text: "   ", valid: true },
      ],
    });
    expect(res.validWordsCount).toBe(1);
    expect(res.totalWordsCount).toBe(2);
    expect(res.rawPoints).toBe(5);
    expect(res.points).toBe(5);
    expect(res.floorApplied).toBe(false);
    expect(res.capApplied).toBe(false);
  });

  it("applies the cap for large values", () => {
    const res = computeLettersWords(params, {
      letters: 25,
      words: [
        { text: "ALPHA", valid: true },
        { text: "BETA", valid: true },
        { text: "GAMMA", valid: true },
      ],
    });
    expect(res.rawPoints).toBe(34);
    expect(res.points).toBe(20);
    expect(res.floorApplied).toBe(false);
    expect(res.capApplied).toBe(true);
    expect(res.detailText).toContain("cap applied -> 20");
  });

  it("rejects negative letter counts", () => {
    expect(() =>
      computeLettersWords(params, { letters: -1, words: [] }),
    ).toThrow(/non-negative integer/);
  });
});

describe("computeCappedCounter (numeric and object input)", () => {
  const baseParams = {
    points_per_unit: 4,
    unit_label: "chiffre correct",
    max_units: 4,
    cap_points: 16,
    floor_points: 0,
  };

  it("handles 0 through max_units with no floor", () => {
    expect(computeCappedCounter(baseParams, 0).value).toBe(0);
    expect(computeCappedCounter(baseParams, 3).value).toBe(12);
    expect(computeCappedCounter(baseParams, 4).value).toBe(16);
  });

  it("applies cap when count * points_per_unit exceeds cap_points", () => {
    const cappedParams = {
      ...baseParams,
      max_units: 6,
      cap_points: 16,
    };
    const res = computeCappedCounter(cappedParams, 5);
    expect(res.value).toBe(16);
    expect(res.detail.rawPoints).toBe(20);
    expect(res.detail.capped).toBe(true);
  });

  it("rejects negative, fractional, and above-max values", () => {
    expect(() => computeCappedCounter(baseParams, -1)).toThrow(/non-negative/);
    expect(() => computeCappedCounter(baseParams, 1.5)).toThrow(/non-negative/);
    expect(() => computeCappedCounter(baseParams, 5)).toThrow(/cannot exceed max_units/);
  });
});

describe("computeTargetedCounter & boundsCappedCounter (Secret Card)", () => {
  const perTargetParams = {
    points_per_unit: 2,
    unit_label: "correct digit",
    max_units: 4,
    cap_scope: "per_target" as const,
    cap_points: 8,
    floor_points: 0,
  };

  const perTeamParams = {
    ...perTargetParams,
    cap_scope: "per_team" as const,
    cap_points: 8,
  };

  it("sums multiple targets under per_target scope and ignores own team", () => {
    const empty = computeTargetedCounter(perTargetParams, {}, 1);
    expect(empty).toEqual({
      points: 0,
      totalDigits: 0,
      rawPoints: 0,
      capped: false,
      perTarget: [],
    });

    const res = computeTargetedCounter(
      perTargetParams,
      { 1: 4, 4: 2, 6: 1, 7: 4 },
      1,
    );
    expect(res.totalDigits).toBe(7);
    expect(res.rawPoints).toBe(14);
    expect(res.points).toBe(14);
    expect(res.capped).toBe(false);
    expect(res.perTarget).toEqual([
      { targetTeam: 4, digits: 2, rawPoints: 4, points: 4, capped: false },
      { targetTeam: 6, digits: 1, rawPoints: 2, points: 2, capped: false },
      { targetTeam: 7, digits: 4, rawPoints: 8, points: 8, capped: false },
    ]);
  });

  it("applies a single cap across all targets when cap_scope is per_team", () => {
    const res = computeTargetedCounter(
      perTeamParams,
      { 4: 3, 6: 3 },
      1,
    );
    expect(res.totalDigits).toBe(6);
    expect(res.rawPoints).toBe(12);
    expect(res.points).toBe(8);
    expect(res.capped).toBe(true);
  });

  it("rejects counts above max_units or negative counts without clamping", () => {
    expect(() =>
      computeTargetedCounter(perTargetParams, { 4: 5 }, 1),
    ).toThrow(/cannot exceed max_units/);
    expect(() =>
      computeTargetedCounter(perTargetParams, { 4: -1 }, 1),
    ).toThrow(/non-negative integer/);
  });

  it("computes bounds for per_target using (teamCount - 1) and per_team using cap_points", () => {
    expect(boundsCappedCounter(perTargetParams, { teamCount: 11 })).toEqual({
      min_points: 0,
      max_points: 80,
    });
    expect(boundsCappedCounter(perTeamParams, { teamCount: 11 })).toEqual({
      min_points: 0,
      max_points: 8,
    });
    expect(
      formatCappedCounterScale(perTargetParams, "HP", { teamCount: 11 }),
    ).toContain("max 40 digits across 10 target teams");
  });
});
