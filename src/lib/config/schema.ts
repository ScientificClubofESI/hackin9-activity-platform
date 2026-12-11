import { z } from "zod";
import {
  DEFAULT_TEAM_NAME_TEMPLATE,
  formatDefaultTeamName,
} from "@/lib/formatters";
import { computeActivityBounds } from "@/lib/rules";

const nonEmptyTrimmedString = z.string().trim().min(1, "Must be non-empty");
const nonNegativeInt = z.number().int().min(0);
const positiveInt = z.number().int().min(1);

export const memberValidationParamsSchema = z.object({
  participation_points: nonNegativeInt,
  min_validated_members: positiveInt,
  completion_bonus: z.object({
    top_n: positiveInt,
    points: nonNegativeInt,
  }),
  absence_points: nonNegativeInt,
});

const lettersWordsCounterParamsSchema = z
  .object({
    points_per_letter: nonNegativeInt,
    points_per_word: nonNegativeInt,
    floor_points: nonNegativeInt,
    cap_points: nonNegativeInt,
    absence_points: nonNegativeInt,
  })
  .refine((p) => p.cap_points >= p.floor_points, {
    message: "cap_points must be >= floor_points",
    path: ["cap_points"],
  });

export const rankingParamsSchema = z.object({
  podium_points: z
    .array(nonNegativeInt)
    .min(1, "At least one podium place is required"),
  participation_points: nonNegativeInt,
  participation_default: z.enum(["absent", "present"]),
  absence_points: nonNegativeInt,
  action_label: z.string().trim().min(2).max(16).optional(),
  custom: z.boolean().optional(),
  created_by: z.string().optional(),
  created_at: z.string().optional(),
  hidden: z.boolean().optional(),
});

const configRankingParamsSchema = rankingParamsSchema.superRefine((p, ctx) => {
  for (let i = 1; i < p.podium_points.length; i++) {
    if (p.podium_points[i] > p.podium_points[i - 1]) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "podium_points must be ordered from highest to lowest",
        path: ["podium_points", i],
      });
    }
  }
  const lowestPodium = p.podium_points[p.podium_points.length - 1];
  if (lowestPodium < p.participation_points) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Lowest podium score must be >= participation_points",
      path: ["podium_points"],
    });
  }
});

export const cappedCounterParamsSchema = z
  .object({
    points_per_unit: nonNegativeInt,
    unit_label: nonEmptyTrimmedString,
    max_units: positiveInt,
    cap_scope: z.enum(["per_target", "per_team"]).default("per_team"),
    cap_points: nonNegativeInt,
    floor_points: nonNegativeInt,
    targeted: z.boolean().optional(),
    custom: z.boolean().optional(),
    created_by: z.string().optional(),
    created_at: z.string().optional(),
    hidden: z.boolean().optional(),
  })
  .superRefine((p, ctx) => {
    if (p.cap_points < p.floor_points) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "cap_points must be >= floor_points",
        path: ["cap_points"],
      });
    }
    if (p.cap_scope === "per_target" && p.max_units * p.points_per_unit < p.cap_points) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "max_units * points_per_unit must reach cap_points",
        path: ["cap_points"],
      });
    }
  });

const activityBaseSchema = z.object({
  id: z
    .string()
    .trim()
    .regex(/^[a-z0-9_]+$/, "Activity id must contain lowercase letters, digits, or underscores"),
  name: nonEmptyTrimmedString,
  order: positiveInt,
  input_mode: nonEmptyTrimmedString,
  min_points: nonNegativeInt,
  max_points: nonNegativeInt,
});

const activitySchema = z
  .discriminatedUnion("rule_type", [
    activityBaseSchema.extend({
      rule_type: z.literal("member_validation"),
      params: memberValidationParamsSchema,
    }),
    activityBaseSchema.extend({
      rule_type: z.literal("letters_words_counter"),
      params: lettersWordsCounterParamsSchema,
    }),
    activityBaseSchema.extend({
      rule_type: z.literal("ranking"),
      params: configRankingParamsSchema,
    }),
    activityBaseSchema.extend({
      rule_type: z.literal("capped_counter"),
      params: cappedCounterParamsSchema,
    }),
  ])
  .superRefine((act, ctx) => {
    if (act.max_points < act.min_points) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "max_points must be >= min_points",
        path: ["max_points"],
      });
    }
  });

const slotSchema = z.object({
  number: positiveInt,
  start_time: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "start_time must use HH:MM 24h format"),
});

const extraTimeTierSchema = z.object({
  added_seconds: positiveInt,
  total_cost: positiveInt,
});

export const hackinConfigSchema = z
  .object({
    settings: z.object({
      event_name: nonEmptyTrimmedString,
      ui_language: nonEmptyTrimmedString,
      labels: z.object({
        currency_short: nonEmptyTrimmedString,
        currency_name: nonEmptyTrimmedString,
        team: nonEmptyTrimmedString,
        technical_team: nonEmptyTrimmedString,
        secret_card: nonEmptyTrimmedString,
      }),
      modules: z.object({
        points: z.boolean(),
        evaluation: z.boolean(),
      }),
      teams: z
        .object({
          default_name_template: nonEmptyTrimmedString
            .refine((t) => t.includes("{number}"), {
              message: "settings.teams.default_name_template must include {number}",
            })
            .default(DEFAULT_TEAM_NAME_TEMPLATE),
        })
        .default({ default_name_template: DEFAULT_TEAM_NAME_TEMPLATE }),
    }),
    access: z.object({
      code_length: z.number().int().min(4).max(12),
      max_failed_attempts: positiveInt,
      lockout_minutes: positiveInt,
      session_duration_hours: positiveInt,
    }),
    technical_team: z.object({
      code: nonEmptyTrimmedString.max(
        72,
        "Technical team password must be at most 72 characters",
      ),
    }),
    organizers: z
      .array(nonEmptyTrimmedString)
      .min(1, "At least one organizer is required"),
    teamCount: positiveInt.optional(),
    teams: z
      .array(
        z.object({
          number: positiveInt,
          name: nonEmptyTrimmedString.optional(),
          code: z.string().trim().optional().default(""),
          members: z
            .array(nonEmptyTrimmedString)
            .optional()
            .default([]),
        }),
      )
      .min(1, "At least one team is required"),
    scoring: z.object({
      starting_points: nonNegativeInt,
      allow_negative_total: z.boolean(),
      expected_max_total: positiveInt,
      team_earned_ceiling: positiveInt.nullable().default(null),
    }),
    activities: z
      .array(activitySchema)
      .min(1, "At least one activity is required"),
    offers: z.object({
      presentation_slot: z.object({
        enabled: z.boolean(),
        name: nonEmptyTrimmedString,
        price: nonNegativeInt,
        max_per_team: positiveInt,
        slot_exclusive: z.boolean(),
        random_draw_for_remaining: z.boolean(),
        slots: z.array(slotSchema).min(1),
        base_duration_minutes: positiveInt,
      }),
      extra_time: z.object({
        enabled: z.boolean(),
        name: nonEmptyTrimmedString,
        step_seconds: positiveInt,
        tiers: z.array(extraTimeTierSchema).min(1),
        one_active_tier_per_team: z.boolean(),
        upgrade_pays_difference: z.boolean(),
        downgrade_allowed: z.boolean(),
      }),
      transfers: z.object({
        enabled: z.boolean(),
        min_amount: positiveInt,
        secret_card_digit_positions: z
          .array(z.number().int().min(1).max(4))
          .min(1)
          .max(4),
        require_digit_verified: z.boolean(),
      }),
    }),
    evaluation: z.object({
      enabled: z.boolean(),
      scale: z
        .object({
          min: z.number().int().min(1).max(5),
          max: z.number().int().min(1).max(5),
        })
        .refine((s) => s.min < s.max, {
          message: "evaluation.scale.min must be < evaluation.scale.max",
          path: ["max"],
        }),
      justification: z
        .object({
          min_length: positiveInt,
          max_length: positiveInt,
        })
        .refine((j) => j.max_length >= j.min_length, {
          message: "justification.max_length must be >= min_length",
          path: ["max_length"],
        }),
      ui_language: nonEmptyTrimmedString,
      one_submission_per_device_per_team: z.boolean(),
      close_grace_seconds: z.number().int().min(0).max(300).default(10),
    }),
  })
  .superRefine((cfg, ctx) => {
    const codeRegex = new RegExp(`^\\d{${cfg.access.code_length}}$`);

    if (cfg.teamCount !== undefined && cfg.teamCount !== cfg.teams.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `teamCount (${cfg.teamCount}) must match teams count (${cfg.teams.length})`,
        path: ["teamCount"],
      });
    }

    if (/[\u0000-\u001F\u007F]/.test(cfg.technical_team.code)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Technical team password contains unsupported control characters",
        path: ["technical_team", "code"],
      });
    }

    const seenOrganizers = new Set<string>();
    cfg.organizers.forEach((org, i) => {
      const normalized = org.trim().toLowerCase();
      if (seenOrganizers.has(normalized)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate organizer name: "${org}"`,
          path: ["organizers", i],
        });
      }
      seenOrganizers.add(normalized);
    });

    const seenTeamNumbers = new Set<number>();
    const seenTeamNames = new Set<string>();
    cfg.teams.forEach((team, i) => {
      if (seenTeamNumbers.has(team.number)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate team number: ${team.number}`,
          path: ["teams", i, "number"],
        });
      }
      seenTeamNumbers.add(team.number);

      if (team.name !== undefined) {
        const normName = team.name.trim().toLowerCase();
        if (seenTeamNames.has(normName)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Duplicate team name: "${team.name}"`,
            path: ["teams", i, "name"],
          });
        }
        seenTeamNames.add(normName);

        const defaultTemplate = cfg.settings.teams.default_name_template;
        const collidesWithOtherDefault = cfg.teams.some(
          (other) =>
            other.number !== team.number &&
            formatDefaultTeamName(other.number, defaultTemplate).toLowerCase() ===
              normName,
        );
        if (collidesWithOtherDefault) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Team ${team.number} name "${team.name}" conflicts with another team's default name`,
            path: ["teams", i, "name"],
          });
        }
      }

      if (team.code !== "" && !codeRegex.test(team.code)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Team ${team.number} code must be exactly ${cfg.access.code_length} numeric digits`,
          path: ["teams", i, "code"],
        });
      }

      const seenMembers = new Set<string>();
      team.members.forEach((member, mIdx) => {
        const normMember = member.trim().toLowerCase();
        if (seenMembers.has(normMember)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Duplicate member "${member}" in team ${team.number}`,
            path: ["teams", i, "members", mIdx],
          });
        }
        seenMembers.add(normMember);
      });
    });

    const seenActivityIds = new Set<string>();
    const seenActivityOrders = new Set<number>();
    let totalMaxPoints = 0;

    cfg.activities.forEach((act, i) => {
      if (seenActivityIds.has(act.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate activity id: "${act.id}"`,
          path: ["activities", i, "id"],
        });
      }
      seenActivityIds.add(act.id);

      if (seenActivityOrders.has(act.order)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate activity order: ${act.order}`,
          path: ["activities", i, "order"],
        });
      }
      seenActivityOrders.add(act.order);

      totalMaxPoints += act.max_points;

      const computed =
        act.rule_type === "member_validation"
          ? computeActivityBounds("member_validation", act.params)
          : act.rule_type === "letters_words_counter"
            ? computeActivityBounds("letters_words_counter", act.params)
            : act.rule_type === "ranking"
              ? computeActivityBounds("ranking", act.params)
              : computeActivityBounds("capped_counter", act.params, {
                  teamCount: getConfiguredTeamCount(cfg),
                });

      if (computed.min_points !== act.min_points) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `min_points (${act.min_points}) does not match params (${computed.min_points})`,
          path: ["activities", i, "min_points"],
        });
      }
      if (computed.max_points !== act.max_points) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `max_points (${act.max_points}) does not match params (${computed.max_points})`,
          path: ["activities", i, "max_points"],
        });
      }
    });

    if (totalMaxPoints !== cfg.scoring.expected_max_total) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Sum of activity max_points (${totalMaxPoints}) must equal scoring.expected_max_total (${cfg.scoring.expected_max_total})`,
        path: ["scoring", "expected_max_total"],
      });
    }

    const seenSlots = new Set<number>();
    cfg.offers.presentation_slot.slots.forEach((slot, i) => {
      if (seenSlots.has(slot.number)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate slot number: ${slot.number}`,
          path: ["offers", "presentation_slot", "slots", i, "number"],
        });
      }
      seenSlots.add(slot.number);
    });

    if (
      cfg.offers.presentation_slot.enabled &&
      cfg.offers.presentation_slot.slots.length < getConfiguredTeamCount(cfg)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Presentation slots count (${cfg.offers.presentation_slot.slots.length}) must be >= teams count (${getConfiguredTeamCount(cfg)})`,
        path: ["offers", "presentation_slot", "slots"],
      });
    }

    const seenTierSeconds = new Set<number>();
    cfg.offers.extra_time.tiers.forEach((tier, i) => {
      if (seenTierSeconds.has(tier.added_seconds)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate extra_time tier added_seconds: ${tier.added_seconds}`,
          path: ["offers", "extra_time", "tiers", i, "added_seconds"],
        });
      }
      seenTierSeconds.add(tier.added_seconds);

      if (tier.added_seconds % cfg.offers.extra_time.step_seconds !== 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Tier added_seconds (${tier.added_seconds}) must be a multiple of step_seconds (${cfg.offers.extra_time.step_seconds})`,
          path: ["offers", "extra_time", "tiers", i, "added_seconds"],
        });
      }

      if (i > 0) {
        const prev = cfg.offers.extra_time.tiers[i - 1];
        if (tier.added_seconds <= prev.added_seconds) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "extra_time tiers must have strictly increasing added_seconds",
            path: ["offers", "extra_time", "tiers", i, "added_seconds"],
          });
        }
        if (tier.total_cost <= prev.total_cost) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "extra_time tiers must have strictly increasing total_cost",
            path: ["offers", "extra_time", "tiers", i, "total_cost"],
          });
        }
      }
    });

    const seenPositions = new Set<number>();
    cfg.offers.transfers.secret_card_digit_positions.forEach((pos, i) => {
      if (seenPositions.has(pos)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate secret_card_digit_position: ${pos}`,
          path: ["offers", "transfers", "secret_card_digit_positions", i],
        });
      }
      seenPositions.add(pos);
    });
  });

export function resolveConfigTeamName(
  team: { number: number; name?: string | null },
  template: string,
): string {
  const trimmed = team.name?.trim();
  return trimmed && trimmed.length > 0
    ? trimmed
    : formatDefaultTeamName(team.number, template);
}

/**
 * Single configured team-count accessor: reads `config.teamCount` when present
 * and falls back to `config.teams.length`.
 */
export function getConfiguredTeamCount(
  cfg: Pick<HackinConfig, "teamCount" | "teams">,
): number {
  return cfg.teamCount ?? cfg.teams.length;
}

export type HackinConfig = z.infer<typeof hackinConfigSchema>;
export type HackinActivityConfig = HackinConfig["activities"][number];
