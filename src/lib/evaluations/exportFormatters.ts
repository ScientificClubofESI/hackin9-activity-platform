import { formatTeamLabel } from "@/lib/formatters";

export interface ExportableEvaluationRow {
  teamNumber: number;
  teamName: string;
  score: number;
  justification: string;
  hidden: boolean;
}

export interface SanitizedEvaluationExport {
  team: string;
  score: number;
  justification: string;
  hidden: boolean;
}

function escapeCsvCell(value: string): string {
  if (
    value.includes('"') ||
    value.includes(",") ||
    value.includes("\n") ||
    value.includes("\r")
  ) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/**
 * Strips all ids and timestamps, producing team, score, justification, hidden only.
 */
export function buildSanitizedExportRecords(
  rows: ExportableEvaluationRow[],
): SanitizedEvaluationExport[] {
  return rows.map((row) => ({
    team: formatTeamLabel(row.teamNumber, row.teamName),
    score: row.score,
    justification: row.justification,
    hidden: row.hidden,
  }));
}

/**
 * Serializes evaluations to UTF-8 CSV with BOM for Arabic Excel compatibility.
 */
export function buildEvaluationsCsv(rows: ExportableEvaluationRow[]): string {
  const sanitized = buildSanitizedExportRecords(rows);
  const lines = ["team,score,justification,hidden"];
  for (const r of sanitized) {
    lines.push(
      [
        escapeCsvCell(r.team),
        String(r.score),
        escapeCsvCell(r.justification),
        String(r.hidden),
      ].join(","),
    );
  }
  return `\uFEFF${lines.join("\r\n")}`;
}

export function buildEvaluationsJson(rows: ExportableEvaluationRow[]): string {
  return JSON.stringify(buildSanitizedExportRecords(rows), null, 2);
}
