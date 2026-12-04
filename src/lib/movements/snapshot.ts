import type { RuleType } from "@/lib/rules/types";

export interface RuleSnapshot {
  rule_type: RuleType;
  params: Record<string, unknown>;
}

/**
 * Captures an immutable JSON snapshot of the rule_type and params used at entry time
 * so future config.json updates never alter point history.
 */
export function buildRuleSnapshot(
  ruleType: RuleType,
  params: object,
): RuleSnapshot {
  return {
    rule_type: ruleType,
    params: structuredClone(params) as Record<string, unknown>,
  };
}
