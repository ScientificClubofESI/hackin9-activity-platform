import { describe, expect, it } from "vitest";
import {
  boundsRanking,
  computeActivityBounds,
  computeRankingBatch,
  getRequiredPodiumPlaces,
  validateRankingCompletion,
} from "@/lib/rules";

const sharkTankParams = {
  podium_points: [34, 24, 14],
  participation_points: 4,
  participation_default: "absent" as const,
  absence_points: 0,
};

const randomObjectParams = {
  podium_points: [15, 13, 10],
  participation_points: 6,
  participation_default: "present" as const,
  absence_points: 0,
};

describe("computeRankingBatch & validateRankingCompletion", () => {
  it("awards 34/24/14/4/0 for Shark Tank Pitch and 15/13/10/6/0 for Random Object Game", () => {
    const inputs = [
      { teamNumber: 1, participating: true, place: 1 },
      { teamNumber: 2, participating: true, place: 2 },
      { teamNumber: 3, participating: true, place: 3 },
      { teamNumber: 4, participating: true, place: null },
      { teamNumber: 5, participating: false, place: null },
    ];

    const sharkRes = computeRankingBatch(sharkTankParams, inputs);
    expect(sharkRes.map((r) => [r.teamNumber, r.points, r.tier])).toEqual([
      [1, 34, "podium"],
      [2, 24, "podium"],
      [3, 14, "podium"],
      [4, 4, "participation"],
      [5, 0, "absent"],
    ]);

    const randomRes = computeRankingBatch(randomObjectParams, inputs);
    expect(randomRes.map((r) => [r.teamNumber, r.points, r.tier])).toEqual([
      [1, 15, "podium"],
      [2, 13, "podium"],
      [3, 10, "podium"],
      [4, 6, "participation"],
      [5, 0, "absent"],
    ]);
  });

  it("swaps computed scores cleanly when params are swapped and derives badge min/max strictly from params", () => {
    const inputs = [
      { teamNumber: 1, participating: true, place: 1 },
      { teamNumber: 2, participating: true, place: 2 },
      { teamNumber: 3, participating: true, place: 3 },
      { teamNumber: 4, participating: true, place: null },
      { teamNumber: 5, participating: false, place: null },
    ];

    const a = computeRankingBatch(sharkTankParams, inputs).map((r) => r.points);
    const b = computeRankingBatch(randomObjectParams, inputs).map((r) => r.points);
    const aWithB = computeRankingBatch(randomObjectParams, inputs).map(
      (r) => r.points,
    );
    const bWithA = computeRankingBatch(sharkTankParams, inputs).map(
      (r) => r.points,
    );

    expect(aWithB).toEqual(b);
    expect(bWithA).toEqual(a);

    expect(boundsRanking(sharkTankParams)).toEqual({
      min_points: 0,
      max_points: 34,
    });
    expect(boundsRanking(randomObjectParams)).toEqual({
      min_points: 0,
      max_points: 15,
    });
    expect(computeActivityBounds("ranking", sharkTankParams)).toEqual({
      min_points: 0,
      max_points: 34,
    });
    expect(computeActivityBounds("ranking", randomObjectParams)).toEqual({
      min_points: 0,
      max_points: 15,
    });
  });

  it("handles fewer than 3 participating teams by requiring only available places", () => {
    expect(getRequiredPodiumPlaces(2, 3)).toBe(2);
    expect(getRequiredPodiumPlaces(0, 3)).toBe(0);

    const checkTwo = validateRankingCompletion(randomObjectParams, [
      { teamNumber: 1, participating: true, place: 1 },
      { teamNumber: 2, participating: true, place: 2 },
      { teamNumber: 3, participating: false, place: null },
    ]);
    expect(checkTwo).toEqual({
      ready: true,
      requiredPlaces: 2,
      missingPlaces: [],
    });

    const missingSecond = validateRankingCompletion(randomObjectParams, [
      { teamNumber: 1, participating: true, place: 1 },
      { teamNumber: 2, participating: true, place: null },
    ]);
    expect(missingSecond).toEqual({
      ready: false,
      requiredPlaces: 2,
      missingPlaces: [2],
    });
  });

  it("rejects duplicate places across two teams", () => {
    expect(() =>
      computeRankingBatch(randomObjectParams, [
        { teamNumber: 1, participating: true, place: 1 },
        { teamNumber: 2, participating: true, place: 1 },
      ]),
    ).toThrow(/Place #1 cannot be assigned to both/);
  });

  it("rejects duplicate team entries", () => {
    expect(() =>
      computeRankingBatch(sharkTankParams, [
        { teamNumber: 1, participating: true, place: 1 },
        { teamNumber: 1, participating: true, place: 2 },
      ]),
    ).toThrow(/Duplicate team 1/);
  });

  it("rejects assigning a place to a non-participating team", () => {
    expect(() =>
      computeRankingBatch(sharkTankParams, [
        { teamNumber: 1, participating: false, place: 1 },
      ]),
    ).toThrow(/Non-participating team 1 cannot hold place #1/);
  });

  it("rejects out-of-range podium places", () => {
    expect(() =>
      computeRankingBatch(sharkTankParams, [
        { teamNumber: 1, participating: true, place: 4 },
      ]),
    ).toThrow(/out of range/);
  });

  it("scores 11 ranked teams cleanly with podium bonuses for top 3 and base points for remaining teams", () => {
    const elevenInputs = Array.from({ length: 11 }, (_, idx) => {
      const teamNumber = idx + 1;
      return {
        teamNumber,
        participating: teamNumber !== 11,
        place: teamNumber <= 3 ? teamNumber : null,
      };
    });

    const sharkRes = computeRankingBatch(sharkTankParams, elevenInputs);
    expect(sharkRes).toHaveLength(11);
    expect(sharkRes.slice(0, 3).map((r) => r.points)).toEqual([34, 24, 14]);
    expect(sharkRes.slice(3, 10).every((r) => r.points === 4 && r.tier === "participation")).toBe(true);
    expect(sharkRes[10]).toMatchObject({ teamNumber: 11, points: 0, tier: "absent" });

    const randomAllPresent = elevenInputs.map((t) => ({ ...t, participating: true }));
    const randomRes = computeRankingBatch(randomObjectParams, randomAllPresent);
    expect(randomRes).toHaveLength(11);
    expect(randomRes.slice(0, 3).map((r) => r.points)).toEqual([15, 13, 10]);
    expect(randomRes.slice(3).every((r) => r.points === 6 && r.tier === "participation")).toBe(true);
  });
});
