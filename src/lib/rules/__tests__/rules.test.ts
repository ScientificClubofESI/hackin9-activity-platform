import { describe, expect, it } from "vitest";
import {
  computeActivityBounds,
  computeActivityPoints,
  computeCappedCounter,
  computeLettersWordsCounter,
  computeMemberValidation,
  computeRanking,
} from "@/lib/rules";

describe("rule engine", () => {
  describe("member_validation (On-Time Check-in)", () => {
    const params = {
      participation_points: 5,
      min_validated_members: 1,
      completion_bonus: { top_n: 3, points: 10 },
      absence_points: 0,
    };

    it("returns absence_points (0) when zero members are validated", () => {
      const res = computeMemberValidation(params, {
        validatedCount: 0,
        totalMembers: 4,
      });
      expect(res.value).toBe(0);
      expect(res.detail.status).toBe("absent");
    });

    it("awards 5 HP participation for partial validation (>= 1 member)", () => {
      const res = computeMemberValidation(params, {
        validatedCount: 2,
        totalMembers: 4,
      });
      expect(res.value).toBe(5);
      expect(res.detail.status).toBe("partial");
      expect(res.detail.bonusPoints).toBe(0);
    });

    it("awards 15 HP (5 + 10 bonus) for the first 3 complete teams", () => {
      for (const rank of [1, 2, 3]) {
        const res = computeMemberValidation(params, {
          validatedCount: 4,
          totalMembers: 4,
          completionRank: rank,
        });
        expect(res.value).toBe(15);
        expect(res.detail.bonusPoints).toBe(10);
      }
    });

    it("awards only 5 HP when complete team is 4th or later", () => {
      const res = computeMemberValidation(params, {
        validatedCount: 4,
        totalMembers: 4,
        completionRank: 4,
      });
      expect(res.value).toBe(5);
      expect(res.detail.bonusPoints).toBe(0);
    });

    it("rejects validatedCount exceeding totalMembers", () => {
      expect(() =>
        computeMemberValidation(params, {
          validatedCount: 5,
          totalMembers: 4,
        }),
      ).toThrow(/cannot exceed/);
    });
  });

  describe("letters_words_counter (Find the Word)", () => {
    const params = {
      points_per_letter: 1,
      points_per_word: 3,
      floor_points: 5,
      cap_points: 20,
      absence_points: 0,
    };

    it("returns 0 when team did not play", () => {
      const res = computeLettersWordsCounter(params, {
        played: false,
        lettersCount: 10,
        validWordsCount: 5,
      });
      expect(res.value).toBe(0);
      expect(res.detail.clampedReason).toBe("absent");
    });

    it("applies the floor (5 HP) for a team that played with 0 letters and 0 words", () => {
      const res = computeLettersWordsCounter(params, {
        played: true,
        lettersCount: 0,
        validWordsCount: 0,
      });
      expect(res.value).toBe(5);
      expect(res.detail.clampedReason).toBe("floor");
    });

    it("computes 1*letters + 3*words cleanly within floor and cap", () => {
      const res = computeLettersWordsCounter(params, {
        played: true,
        lettersCount: 6,
        validWordsCount: 3,
        words: ["ALPHA", "BETA", "CODE"],
      });
      expect(res.value).toBe(15);
      expect(res.detail.rawPoints).toBe(15);
      expect(res.detail.clampedReason).toBe("none");
    });

    it("caps score at 20 HP", () => {
      const res = computeLettersWordsCounter(params, {
        played: true,
        lettersCount: 18,
        validWordsCount: 4,
      });
      expect(res.value).toBe(20);
      expect(res.detail.rawPoints).toBe(30);
      expect(res.detail.clampedReason).toBe("cap");
    });
  });

  describe("ranking (Shark Tank Pitch & Random Object Game)", () => {
    const sharkTank = {
      podium_points: [34, 24, 14],
      participation_points: 4,
      participation_default: "absent" as const,
      absence_points: 0,
    };

    const randomObject = {
      podium_points: [15, 13, 10],
      participation_points: 6,
      participation_default: "present" as const,
      absence_points: 0,
    };

    it("awards podium points (34/24/14) and participation points (4) for Shark Tank Pitch", () => {
      expect(
        computeRanking(sharkTank, { participated: true, place: 1 }).value,
      ).toBe(34);
      expect(
        computeRanking(sharkTank, { participated: true, place: 2 }).value,
      ).toBe(24);
      expect(
        computeRanking(sharkTank, { participated: true, place: 3 }).value,
      ).toBe(14);
      expect(
        computeRanking(sharkTank, { participated: true, place: 4 }).value,
      ).toBe(4);
      expect(computeRanking(sharkTank, {}).value).toBe(0);
    });

    it("defaults to present for Random Object Game and scores 15/13/10/6/0", () => {
      expect(computeRanking(randomObject, { place: 1 }).value).toBe(15);
      expect(computeRanking(randomObject, { place: 2 }).value).toBe(13);
      expect(computeRanking(randomObject, { place: 3 }).value).toBe(10);
      expect(computeRanking(randomObject, {}).value).toBe(6);
      expect(computeRanking(randomObject, { participated: false }).value).toBe(0);
    });
  });

  describe("capped_counter (Secret Card Deduction)", () => {
    const params = {
      points_per_unit: 4,
      unit_label: "chiffre correct",
      max_units: 4,
      cap_points: 16,
      floor_points: 0,
    };

    it("awards 0, 4, 8, 12, 16 for 0..4 correct digits with no floor", () => {
      for (const count of [0, 1, 2, 3, 4]) {
        expect(computeCappedCounter(params, { count }).value).toBe(count * 4);
      }
    });

    it("rejects counts above max_units", () => {
      expect(() => computeCappedCounter(params, { count: 5 })).toThrow(
        /cannot exceed max_units/,
      );
    });
  });

  describe("registry dispatcher & theoretical max (100 HP)", () => {
    it("computes exact min/max bounds matching 100 HP total", () => {
      const bounds = [
        computeActivityBounds("member_validation", {
          participation_points: 5,
          min_validated_members: 1,
          completion_bonus: { top_n: 3, points: 10 },
          absence_points: 0,
        }),
        computeActivityBounds("letters_words_counter", {
          points_per_letter: 1,
          points_per_word: 3,
          floor_points: 5,
          cap_points: 20,
          absence_points: 0,
        }),
        computeActivityBounds("ranking", {
          podium_points: [34, 24, 14],
          participation_points: 4,
          participation_default: "absent",
          absence_points: 0,
        }),
        computeActivityBounds("ranking", {
          podium_points: [15, 13, 10],
          participation_points: 6,
          participation_default: "present",
          absence_points: 0,
        }),
        computeActivityBounds("capped_counter", {
          points_per_unit: 4,
          unit_label: "chiffre correct",
          max_units: 4,
          cap_points: 16,
          floor_points: 0,
        }),
      ];

      expect(bounds.reduce((acc, b) => acc + b.max_points, 0)).toBe(100);
      expect(
        computeActivityPoints(
          "letters_words_counter",
          {
            points_per_letter: 1,
            points_per_word: 3,
            floor_points: 5,
            cap_points: 20,
            absence_points: 0,
          },
          { played: true, lettersCount: 4, validWordsCount: 2 },
        ).value,
      ).toBe(10);
    });
  });
});
