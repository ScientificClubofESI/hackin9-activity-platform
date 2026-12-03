import { describe, expect, it } from "vitest";
import {
  computeCheckinStandings,
  type CheckinTeamInput,
  type CheckinValidationRecord,
} from "../memberValidation";
import type { MemberValidationParams } from "../types";

const PARAMS: MemberValidationParams = {
  participation_points: 5,
  min_validated_members: 1,
  completion_bonus: {
    top_n: 3,
    points: 10,
  },
  absence_points: 0,
};

function makeTeams(): CheckinTeamInput[] {
  return [
    {
      number: 1,
      name: "Team Alpha",
      members: [
        { id: 101, name: "Ali" },
        { id: 102, name: "Sara" },
      ],
    },
    {
      number: 2,
      name: "Team Beta",
      members: [
        { id: 201, name: "Karim" },
        { id: 202, name: "Lina" },
      ],
    },
    {
      number: 3,
      name: "Team Gamma",
      members: [
        { id: 301, name: "Yacine" },
        { id: 302, name: "Nour" },
      ],
    },
    {
      number: 4,
      name: "Team Delta",
      members: [
        { id: 401, name: "Amine" },
        { id: 402, name: "Meriem" },
      ],
    },
    {
      number: 5,
      name: "Team Epsilon",
      members: [
        { id: 501, name: "Rami" },
        { id: 502, name: "Salma" },
      ],
    },
  ];
}

describe("computeCheckinStandings", () => {
  it("orders complete teams by completion time, ties broken by validation id, and enforces top-N bonus limit", () => {
    const teams = makeTeams();
    const validations: CheckinValidationRecord[] = [
      // Team 2 completes at 08:10:00Z via validation id 4
      { id: 1, team_number: 2, member_id: 201, validated_at: "2026-12-03T08:05:00Z", validated_by: "Hamza" },
      { id: 4, team_number: 2, member_id: 202, validated_at: "2026-12-03T08:10:00Z", validated_by: "Hamza" },
      // Team 1 ties timestamp 08:10:00Z but has higher validation id 5 -> 2nd place
      { id: 2, team_number: 1, member_id: 101, validated_at: "2026-12-03T08:04:00Z", validated_by: "Hamza" },
      { id: 5, team_number: 1, member_id: 102, validated_at: "2026-12-03T08:10:00Z", validated_by: "Hamza" },
      // Team 3 completes 3rd at 08:11:00Z -> 3rd place (last bonus slot)
      { id: 6, team_number: 3, member_id: 301, validated_at: "2026-12-03T08:09:00Z", validated_by: "Hamza" },
      { id: 7, team_number: 3, member_id: 302, validated_at: "2026-12-03T08:11:00Z", validated_by: "Hamza" },
      // Team 4 completes 4th at 08:12:00Z -> exceeds top_n=3 -> no bonus
      { id: 8, team_number: 4, member_id: 401, validated_at: "2026-12-03T08:08:00Z", validated_by: "Hamza" },
      { id: 9, team_number: 4, member_id: 402, validated_at: "2026-12-03T08:12:00Z", validated_by: "Hamza" },
      // Team 5 has only 1 of 2 members validated -> incomplete (participation only)
      { id: 10, team_number: 5, member_id: 501, validated_at: "2026-12-03T08:01:00Z", validated_by: "Hamza" },
    ];

    const standings = computeCheckinStandings(teams, validations, PARAMS);

    const t2 = standings.find((s) => s.teamNumber === 2)!;
    const t1 = standings.find((s) => s.teamNumber === 1)!;
    const t3 = standings.find((s) => s.teamNumber === 3)!;
    const t4 = standings.find((s) => s.teamNumber === 4)!;
    const t5 = standings.find((s) => s.teamNumber === 5)!;

    expect(t2.status).toBe("complete");
    expect(t2.bonusRank).toBe(1);
    expect(t2.points).toBe(15);
    expect(t2.completionTime).toBe("2026-12-03T08:10:00Z");

    expect(t1.status).toBe("complete");
    expect(t1.bonusRank).toBe(2);
    expect(t1.points).toBe(15);

    expect(t3.status).toBe("complete");
    expect(t3.bonusRank).toBe(3);
    expect(t3.points).toBe(15);

    expect(t4.status).toBe("complete");
    expect(t4.bonusRank).toBeNull();
    expect(t4.bonusPoints).toBe(0);
    expect(t4.points).toBe(5);

    expect(t5.status).toBe("incomplete");
    expect(t5.bonusRank).toBeNull();
    expect(t5.completionTime).toBeNull();
    expect(t5.validatedCount).toBe(1);
    expect(t5.totalMembers).toBe(2);
    expect(t5.points).toBe(5);
  });

  it("ignores cancelled validations and promotes next complete team when a leader loses completeness", () => {
    const teams = makeTeams().slice(0, 4);
    const validations: CheckinValidationRecord[] = [
      // Team 1 was 1st, then member 102 is cancelled
      { id: 1, team_number: 1, member_id: 101, validated_at: "2026-12-03T08:01:00Z", validated_by: "Hamza" },
      { id: 2, team_number: 1, member_id: 102, validated_at: "2026-12-03T08:02:00Z", validated_by: "Hamza", cancelled: true },
      // Teams 2, 3, 4 are complete
      { id: 3, team_number: 2, member_id: 201, validated_at: "2026-12-03T08:03:00Z", validated_by: "Hamza" },
      { id: 4, team_number: 2, member_id: 202, validated_at: "2026-12-03T08:04:00Z", validated_by: "Hamza" },
      { id: 5, team_number: 3, member_id: 301, validated_at: "2026-12-03T08:05:00Z", validated_by: "Hamza" },
      { id: 6, team_number: 3, member_id: 302, validated_at: "2026-12-03T08:06:00Z", validated_by: "Hamza" },
      { id: 7, team_number: 4, member_id: 401, validated_at: "2026-12-03T08:07:00Z", validated_by: "Hamza" },
      { id: 8, team_number: 4, member_id: 402, validated_at: "2026-12-03T08:08:00Z", validated_by: "Hamza" },
    ];

    const standings = computeCheckinStandings(teams, validations, PARAMS);

    const t1 = standings.find((s) => s.teamNumber === 1)!;
    const t2 = standings.find((s) => s.teamNumber === 2)!;
    const t3 = standings.find((s) => s.teamNumber === 3)!;
    const t4 = standings.find((s) => s.teamNumber === 4)!;

    expect(t1.status).toBe("incomplete");
    expect(t1.validatedCount).toBe(1);
    expect(t1.completionTime).toBeNull();
    expect(t1.bonusRank).toBeNull();
    expect(t1.points).toBe(5);

    expect(t2.bonusRank).toBe(1);
    expect(t3.bonusRank).toBe(2);
    expect(t4.bonusRank).toBe(3);
    expect(t4.points).toBe(15);
  });

  it("gives 0 points to teams with zero validations and prevents zero-member teams from completing", () => {
    const teams: CheckinTeamInput[] = [
      {
        number: 1,
        name: "Team Alpha",
        members: [{ id: 101, name: "Ali" }],
      },
      {
        number: 2,
        name: "Team Empty",
        members: [],
      },
    ];

    const standings = computeCheckinStandings(teams, [], PARAMS);

    expect(standings[0]).toMatchObject({
      teamNumber: 1,
      validatedCount: 0,
      totalMembers: 1,
      hasZeroMembers: false,
      status: "not_arrived",
      bonusRank: null,
      points: 0,
    });

    expect(standings[1]).toMatchObject({
      teamNumber: 2,
      validatedCount: 0,
      totalMembers: 0,
      hasZeroMembers: true,
      status: "not_arrived",
      bonusRank: null,
      points: 0,
    });
  });
});
