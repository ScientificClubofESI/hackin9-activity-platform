import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import bcrypt from "bcryptjs";
import dotenv from "dotenv";
import { resolveConfigTeamName, type HackinConfig } from "../src/lib/config/schema";

export type VerificationStatus = "verified" | "MISMATCH" | "missing in database";

export interface TeamCodeRow {
  teamNumber: number;
  teamName: string;
  accessCode: string;
  status: VerificationStatus;
}

export interface AccessExportReport {
  eventName: string;
  generatedAt: string;
  outputDir: string;
  csvPath: string;
  htmlPath: string;
  teamRows: TeamCodeRow[];
  techRow: {
    label: string;
    accessCode: string;
    status: VerificationStatus;
  };
  verifiedCount: number;
  mismatchTeamNumbers: number[];
  missingTeamNumbers: number[];
}

export interface DbTeamHashRow {
  number: number;
  name: string;
  code_hash: string;
}

export interface DbTechHashRow {
  id: number;
  code_hash: string;
}

export interface AccessExportDeps {
  cwd: string;
  now: () => Date;
  loadConfig: () => HackinConfig;
  fetchDbAuthState: () => Promise<{
    teams: DbTeamHashRow[];
    technical: DbTechHashRow | null;
  }>;
  compareCode: (plain: string, hash: string) => Promise<boolean>;
  isPathGitIgnored: (targetPath: string) => boolean;
  loadBrandLogoDataUri: () => string | null;
}

const CONFIRM_USAGE =
  "Usage: npm run export:codes -- --confirm\nRefusing to export without --confirm.";

export function parseExportCodesArgs(argv: string[]): {
  confirmed: boolean;
  help: boolean;
} {
  let confirmed = false;
  let help = false;

  for (const arg of argv) {
    if (arg === "--confirm") {
      confirmed = true;
    } else if (arg === "--help" || arg === "-h") {
      help = true;
    } else {
      throw new Error(`Unknown argument: ${arg}\n${CONFIRM_USAGE}`);
    }
  }

  return { confirmed, help };
}

export function checkGitIgnored(
  targetPath: string,
  cwd: string = process.cwd(),
): boolean {
  try {
    const relative = path.relative(cwd, path.resolve(cwd, targetPath));
    if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
      return false;
    }
    execFileSync("git", ["check-ignore", "-q", relative], {
      cwd,
      stdio: "ignore",
    });
    return true;
  } catch {
    return false;
  }
}

function csvEscape(value: unknown): string {
  if (value === null || value === undefined) return "";
  const str = String(value);
  if (
    str.includes('"') ||
    str.includes(",") ||
    str.includes("\n") ||
    str.includes("\r")
  ) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function buildAccessCodesCsv(
  teamRows: TeamCodeRow[],
  techRow?: {
    label: string;
    accessCode: string;
    status: VerificationStatus;
  } | null,
): string {
  const headers = ["team_number", "team_name", "access_code", "status"];
  const lines = [headers.join(",")];

  for (const row of teamRows) {
    lines.push(
      [row.teamNumber, row.teamName, row.accessCode, row.status]
        .map(csvEscape)
        .join(","),
    );
  }

  if (techRow) {
    lines.push(
      ["TECH", techRow.label, techRow.accessCode, techRow.status]
        .map(csvEscape)
        .join(","),
    );
  }

  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

export function loadDefaultLogoDataUri(cwd: string = process.cwd()): string | null {
  const svgPath = path.resolve(cwd, "public/brand/logos/TextualLogo.svg");
  if (!existsSync(svgPath)) return null;
  const raw = readFileSync(svgPath, "utf8");
  return `data:image/svg+xml;base64,${Buffer.from(raw, "utf8").toString("base64")}`;
}

export function buildAccessCardsHtml(input: {
  eventName: string;
  generatedAtIso: string;
  logoDataUri: string | null;
  teamRows: TeamCodeRow[];
  techRow?: {
    label: string;
    accessCode: string;
    status: VerificationStatus;
  } | null;
}): string {
  const cardsPerPage = 8;
  const dateDisplay = input.generatedAtIso.replace("T", " ").slice(0, 16) + " UTC";

  const allCards: Array<{ kind: "team" | "tech"; html: string }> =
    input.teamRows.map((row) => ({
      kind: "team",
      html: `<article class="card">
  <div class="card-top">
    <span class="team-num">Team #${row.teamNumber}</span>
    <span class="status">${escapeHtml(row.status)}</span>
  </div>
  <h2 class="team-name" dir="auto">${escapeHtml(row.teamName)}</h2>
  <div class="code-box">
    <span class="code-label">Access Code</span>
    <div class="code-digits">${escapeHtml(row.accessCode)}</div>
  </div>
</article>`,
    }));

  // Group participant team cards into pages of 8 (A4 portrait: 2 cols x 4 rows)
  const pagesHtml: string[] = [];
  for (let i = 0; i < allCards.length; i += cardsPerPage) {
    const slice = allCards.slice(i, i + cardsPerPage);
    const isLastSheet = !input.techRow && i + cardsPerPage >= allCards.length;
    pagesHtml.push(renderSheetPage(slice.map((c) => c.html), isLastSheet));
  }

  // Place Technical Team card on its own final sheet clearly marked ORGANIZERS ONLY
  if (input.techRow) {
    const techCardHtml = `<article class="card card-tech">
  <div class="org-banner">ORGANIZERS ONLY — DO NOT DISTRIBUTE</div>
  <div class="card-top">
    <span class="team-num">Technical Access</span>
    <span class="status">${escapeHtml(input.techRow.status)}</span>
  </div>
  <h2 class="team-name">${escapeHtml(input.techRow.label)}</h2>
  <div class="code-box">
    <span class="code-label">Technical Password</span>
    <div class="code-digits">${escapeHtml(input.techRow.accessCode)}</div>
  </div>
</article>`;
    pagesHtml.push(renderSheetPage([techCardHtml], true));
  }

  function renderSheetPage(cards: string[], isLast: boolean): string {
    const logoTag = input.logoDataUri
      ? `<span class="logo-pill"><img src="${input.logoDataUri}" alt="${escapeHtml(input.eventName)}" class="logo-img" /></span>`
      : `<span class="event-title">${escapeHtml(input.eventName)}</span>`;
    return `<section class="sheet${isLast ? " sheet-last" : ""}">
  <header class="sheet-header">
    <div class="brand-line">${logoTag}</div>
    <div class="meta-line">
      <span>Generated: ${escapeHtml(dateDisplay)}</span>
      <strong>Confidential. Print, hand out, then destroy.</strong>
    </div>
  </header>
  <div class="grid">
    ${cards.join("\n    ")}
  </div>
</section>`;
  }

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(input.eventName)} — Access Codes (Confidential)</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 10mm;
    }
    * {
      box-sizing: border-box;
    }
    body {
      margin: 0;
      padding: 0;
      font-family: system-ui, -apple-system, "Segoe UI", Arial, sans-serif;
      color: #02153b;
      background: #ffffff;
    }
    .sheet {
      width: 190mm;
      margin: 0 auto;
      padding: 2mm 0;
      page-break-after: always;
      break-after: page;
    }
    .sheet-last {
      page-break-after: auto;
      break-after: auto;
    }
    .sheet-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      border-bottom: 1.5px solid #02153b;
      padding-bottom: 3mm;
      margin-bottom: 5mm;
      gap: 4mm;
    }
    .brand-line {
      display: flex;
      align-items: center;
      gap: 3mm;
    }
    .logo-pill {
      display: inline-flex;
      align-items: center;
      background: #02153b;
      padding: 2px 8px;
      border-radius: 4px;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .logo-img {
      height: 16px;
      width: auto;
      display: block;
    }
    .event-title {
      font-weight: 700;
      font-size: 12pt;
    }
    .meta-line {
      text-align: right;
      font-size: 8.5pt;
      line-height: 1.35;
    }
    .meta-line strong {
      display: block;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 5mm;
    }
    .card {
      border: 1px dashed #334155;
      border-radius: 4px;
      padding: 5mm;
      height: 58mm;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .card-tech {
      border: 2px solid #02153b;
      grid-column: 1 / -1;
      height: auto;
      min-height: 64mm;
    }
    .org-banner {
      background: #02153b;
      color: #ffffff;
      font-size: 9pt;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-align: center;
      padding: 2mm 3mm;
      border-radius: 3px;
      margin-bottom: 3mm;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .card-top {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      font-size: 9pt;
      color: #334155;
    }
    .team-num {
      font-weight: 700;
      color: #02153b;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    .status {
      font-size: 7.5pt;
      text-transform: uppercase;
    }
    .team-name {
      margin: 1mm 0 2mm;
      font-size: 13pt;
      font-weight: 700;
      line-height: 1.25;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .code-box {
      border-top: 1px solid #cbd5e1;
      padding-top: 3mm;
    }
    .code-label {
      display: block;
      font-size: 7.5pt;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: #475569;
      margin-bottom: 1mm;
    }
    .code-digits {
      font-family: ui-monospace, "Cascadia Mono", Consolas, monospace;
      font-size: 26pt;
      font-weight: 700;
      letter-spacing: 0.16em;
      color: #02153b;
    }
  </style>
</head>
<body>
${pagesHtml.join("\n")}
</body>
</html>
`;
}

export function formatExportConsoleSummary(
  report: Pick<
    AccessExportReport,
    | "eventName"
    | "outputDir"
    | "teamRows"
    | "techRow"
    | "verifiedCount"
    | "mismatchTeamNumbers"
    | "missingTeamNumbers"
  >,
  cwd: string = process.cwd(),
): string {
  const relDir = path.relative(cwd, report.outputDir) || report.outputDir;
  const totalTargets = report.teamRows.length + 1;
  const techMismatch = report.techRow.status === "MISMATCH";
  const techMissing = report.techRow.status === "missing in database";
  const totalMismatches = report.mismatchTeamNumbers.length + (techMismatch ? 1 : 0);
  const totalMissing = report.missingTeamNumbers.length + (techMissing ? 1 : 0);

  const lines = [
    `Access codes verified & exported for ${report.eventName}.`,
    `Teams exported: ${report.teamRows.length} (+ 1 Technical Team = ${totalTargets} total)`,
    `Verified: ${report.verifiedCount}/${totalTargets}`,
    `Mismatches: ${totalMismatches}`,
    `Missing in database: ${totalMissing}`,
  ];

  if (report.mismatchTeamNumbers.length > 0) {
    lines.push(
      `Mismatch team numbers: ${report.mismatchTeamNumbers.join(", ")}`,
    );
  }
  if (techMismatch) {
    lines.push("Technical Team status: MISMATCH");
  }
  if (report.missingTeamNumbers.length > 0) {
    lines.push(
      `Missing team numbers in database: ${report.missingTeamNumbers.join(", ")}`,
    );
  }
  if (techMissing) {
    lines.push("Technical Team status: missing in database");
  }

  lines.push(`Output directory: ${relDir}`);
  lines.push(
    "CONFIDENTIAL: Folder contains clear-text access codes. Print, distribute securely, then delete.",
  );

  return lines.join("\n");
}

function setRestrictivePermissions(targetPath: string, mode: number): void {
  try {
    chmodSync(targetPath, mode);
  } catch {
    // OS/filesystem does not support POSIX permissions cleanly
  }
}

export async function runAccessCodesExport(
  deps: AccessExportDeps,
): Promise<AccessExportReport> {
  const now = deps.now();
  const stamp = now.toISOString().replace(/[:.]/g, "-");
  const backupsRoot = path.resolve(deps.cwd, "backups");
  const outDir = path.resolve(backupsRoot, `codes-${stamp}`);
  const csvPath = path.join(outDir, "access-codes.csv");
  const htmlPath = path.join(outDir, "access-cards.html");

  // Enforce strict git-ignore safety BEFORE touching DB or creating files
  const outDirRel = path.relative(deps.cwd, outDir);
  const csvRel = path.relative(deps.cwd, csvPath);
  const htmlRel = path.relative(deps.cwd, htmlPath);
  if (
    outDirRel.startsWith("..") ||
    !deps.isPathGitIgnored(outDirRel) ||
    !deps.isPathGitIgnored(csvRel) ||
    !deps.isPathGitIgnored(htmlRel) ||
    !deps.isPathGitIgnored("access-codes.csv") ||
    !deps.isPathGitIgnored("access-cards.html")
  ) {
    throw new Error(
      "Refusing to export: output folder or exported filenames are not covered by .gitignore.",
    );
  }

  const config = deps.loadConfig();
  const template = config.settings.teams.default_name_template;
  const dbState = await deps.fetchDbAuthState();

  const dbTeamsByNumber = new Map<number, DbTeamHashRow>();
  for (const row of dbState.teams) {
    dbTeamsByNumber.set(Number(row.number), {
      number: Number(row.number),
      name: String(row.name),
      code_hash: String(row.code_hash),
    });
  }

  const sortedTeams = [...config.teams].sort((a, b) => a.number - b.number);
  const teamRows: TeamCodeRow[] = [];
  const mismatchTeamNumbers: number[] = [];
  const missingTeamNumbers: number[] = [];
  let verifiedCount = 0;

  for (const cfgTeam of sortedTeams) {
    const dbTeam = dbTeamsByNumber.get(cfgTeam.number);
    const labelName = dbTeam
      ? dbTeam.name
      : resolveConfigTeamName(cfgTeam, template);

    let status: VerificationStatus;
    if (!dbTeam) {
      status = "missing in database";
      missingTeamNumbers.push(cfgTeam.number);
    } else {
      const matches = await deps.compareCode(cfgTeam.code, dbTeam.code_hash);
      if (matches) {
        status = "verified";
        verifiedCount++;
      } else {
        status = "MISMATCH";
        mismatchTeamNumbers.push(cfgTeam.number);
      }
    }

    teamRows.push({
      teamNumber: cfgTeam.number,
      teamName: labelName,
      accessCode: cfgTeam.code,
      status,
    });
  }

  let techStatus: VerificationStatus;
  if (!dbState.technical) {
    techStatus = "missing in database";
  } else {
    const techMatches = await deps.compareCode(
      config.technical_team.code,
      dbState.technical.code_hash,
    );
    if (techMatches) {
      techStatus = "verified";
      verifiedCount++;
    } else {
      techStatus = "MISMATCH";
    }
  }

  const techRow = {
    label: "Technical Team",
    accessCode: config.technical_team.code,
    status: techStatus,
  };

  mkdirSync(outDir, { recursive: true, mode: 0o700 });
  setRestrictivePermissions(outDir, 0o700);

  const csvContent = buildAccessCodesCsv(teamRows, techRow);
  const htmlContent = buildAccessCardsHtml({
    eventName: config.settings.event_name,
    generatedAtIso: now.toISOString(),
    logoDataUri: deps.loadBrandLogoDataUri(),
    teamRows,
    techRow,
  });

  writeFileSync(csvPath, csvContent, { encoding: "utf8", mode: 0o600 });
  setRestrictivePermissions(csvPath, 0o600);

  writeFileSync(htmlPath, htmlContent, { encoding: "utf8", mode: 0o600 });
  setRestrictivePermissions(htmlPath, 0o600);

  return {
    eventName: config.settings.event_name,
    generatedAt: now.toISOString(),
    outputDir: outDir,
    csvPath,
    htmlPath,
    teamRows,
    techRow,
    verifiedCount,
    mismatchTeamNumbers,
    missingTeamNumbers,
  };
}

async function createDefaultDeps(): Promise<AccessExportDeps> {
  const cwd = process.cwd();
  dotenv.config({ path: path.resolve(cwd, ".env.local"), quiet: true });

  const [{ getConfig }, { getSupabaseAdminClient }] = await Promise.all([
    import("../src/lib/config/loader"),
    import("../src/lib/supabase/server"),
  ]);

  return {
    cwd,
    now: () => new Date(),
    loadConfig: () => getConfig({ fresh: true }),
    fetchDbAuthState: async () => {
      const admin = getSupabaseAdminClient();
      const [teamsRes, techRes] = await Promise.all([
        admin
          .from("teams")
          .select("number, name, code_hash")
          .order("number", { ascending: true }),
        admin
          .from("technical_access")
          .select("id, code_hash")
          .eq("id", 1)
          .maybeSingle(),
      ]);

      if (teamsRes.error) {
        throw new Error(`Failed to read teams from database: ${teamsRes.error.message}`);
      }
      if (techRes.error) {
        throw new Error(
          `Failed to read technical access from database: ${techRes.error.message}`,
        );
      }

      return {
        teams: (teamsRes.data ?? []).map((row) => ({
          number: Number(row.number),
          name: String(row.name),
          code_hash: String(row.code_hash),
        })),
        technical: techRes.data
          ? {
              id: Number(techRes.data.id),
              code_hash: String(techRes.data.code_hash),
            }
          : null,
      };
    },
    compareCode: (plain, hash) => bcrypt.compare(plain, hash),
    isPathGitIgnored: (targetPath) => checkGitIgnored(targetPath, cwd),
    loadBrandLogoDataUri: () => loadDefaultLogoDataUri(cwd),
  };
}

async function main(): Promise<void> {
  const { confirmed, help } = parseExportCodesArgs(process.argv.slice(2));
  if (help || !confirmed) {
    console.log(CONFIRM_USAGE);
    process.exit(help ? 0 : 1);
  }

  const deps = await createDefaultDeps();
  const report = await runAccessCodesExport(deps);
  console.log(formatExportConsoleSummary(report, deps.cwd));
}

if (
  typeof process !== "undefined" &&
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  main().catch((err) => {
    console.error(
      "Access codes export failed:",
      err instanceof Error ? err.message : "Unknown error",
    );
    process.exit(1);
  });
}
