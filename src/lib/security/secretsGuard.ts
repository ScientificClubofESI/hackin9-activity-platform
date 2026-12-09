import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

export interface SecretsGuardResult {
  ok: boolean;
  errors: string[];
}

export interface SecretsGuardOptions {
  cwd?: string;
  gitignoreContent?: string;
  skipGitCheckIgnore?: boolean;
  customSourceEntries?: Array<{ relativePath: string; content: string }>;
}

const LOG_CALL_REGEX =
  /\b(?:console\.(?:log|info|warn|error|debug)|process\.(?:stdout|stderr)\.write)\s*\(([^;]*?)\)/g;

const FORBIDDEN_LOG_TOKEN_REGEX =
  /\b(?:accessCode|team\.code|cfgTeam\.code|technical_team\.code|rawTechPassword|techPassword|plainCode|code_hash|codeHash|csvContent|htmlContent|teamRows|techRow)\b|(?:parsed\.data|input|row|t)\.code\b/;

const EXPORT_SCRIPT_WRITE_OR_NETWORK_REGEX =
  /\.(?:insert|update|upsert|delete|rpc)\s*\(|\bfetch\s*\(/;

function collectCodeFiles(
  rootDir: string,
  baseDir: string,
): Array<{ relativePath: string; content: string }> {
  if (!existsSync(rootDir)) return [];
  const results: Array<{ relativePath: string; content: string }> = [];
  for (const entry of readdirSync(rootDir)) {
    const full = path.join(rootDir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      if (entry === "__tests__" || entry === "node_modules") continue;
      results.push(...collectCodeFiles(full, baseDir));
    } else if (/\.(ts|tsx)$/i.test(entry) && !/\.test\.(ts|tsx)$/i.test(entry)) {
      results.push({
        relativePath: path.relative(baseDir, full).replace(/\\/g, "/"),
        content: readFileSync(full, "utf8"),
      });
    }
  }
  return results;
}

function collectMarkdownFiles(
  rootDir: string,
  baseDir: string,
): Array<{ relativePath: string; content: string }> {
  if (!existsSync(rootDir)) return [];
  const results: Array<{ relativePath: string; content: string }> = [];
  for (const entry of readdirSync(rootDir)) {
    const full = path.join(rootDir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      results.push(...collectMarkdownFiles(full, baseDir));
    } else if (/\.md$/i.test(entry)) {
      results.push({
        relativePath: path.relative(baseDir, full).replace(/\\/g, "/"),
        content: readFileSync(full, "utf8"),
      });
    }
  }
  return results;
}

function checkGitIgnoredStrict(relPath: string, cwd: string): boolean {
  try {
    execFileSync("git", ["check-ignore", "-q", relPath], {
      cwd,
      stdio: "ignore",
    });
    return true;
  } catch {
    return false;
  }
}

export function runRepoSecretsGuard(
  options: SecretsGuardOptions = {},
): SecretsGuardResult {
  const cwd = options.cwd ?? process.cwd();
  const errors: string[] = [];

  // 1. Verify .gitignore covers backups directory, exported file names, .env.local, config.json
  const gitignorePath = path.join(cwd, ".gitignore");
  const gitignoreText =
    options.gitignoreContent ??
    (existsSync(gitignorePath) ? readFileSync(gitignorePath, "utf8") : "");

  const gitignoreLines = gitignoreText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));

  const hasBackupsRule = gitignoreLines.some(
    (l) => l === "/backups" || l === "backups" || l === "backups/",
  );
  if (!hasBackupsRule) {
    errors.push(".gitignore must ignore /backups directory.");
  }
  if (!gitignoreLines.includes("access-codes.csv")) {
    errors.push(".gitignore must explicitly cover access-codes.csv.");
  }
  if (!gitignoreLines.includes("access-cards.html")) {
    errors.push(".gitignore must explicitly cover access-cards.html.");
  }
  if (!gitignoreLines.includes(".env.local")) {
    errors.push(".gitignore must ignore .env.local.");
  }
  if (!gitignoreLines.includes("config.json")) {
    errors.push(".gitignore must ignore config.json.");
  }

  if (!options.skipGitCheckIgnore) {
    for (const samplePath of [
      "backups/codes-guard-check",
      "backups/codes-guard-check/access-codes.csv",
      "backups/codes-guard-check/access-cards.html",
      "access-codes.csv",
      "access-cards.html",
    ]) {
      if (!checkGitIgnoredStrict(samplePath, cwd)) {
        errors.push(`git check-ignore did not match "${samplePath}".`);
      }
    }

    try {
      const statusOut = execFileSync("git", ["status", "--porcelain"], {
        cwd,
        encoding: "utf8",
      });
      for (const line of statusOut.split(/\r?\n/)) {
        if (!line.trim()) continue;
        const rel = line.slice(3).trim();
        if (
          rel === ".env.local" ||
          rel === "config.json" ||
          rel.startsWith("backups/") ||
          rel.endsWith("access-codes.csv") ||
          rel.endsWith("access-cards.html")
        ) {
          errors.push(`Sensitive path appears in git status: "${rel}".`);
        }
      }
    } catch {
      errors.push("Unable to verify git status for sensitive paths.");
    }
  }

  // 2. Static source audit across src/ and scripts/ (no clear-text code logging)
  const sourceFiles =
    options.customSourceEntries ?? [
      ...collectCodeFiles(path.join(cwd, "src"), cwd),
      ...collectCodeFiles(path.join(cwd, "scripts"), cwd),
    ];

  for (const file of sourceFiles) {
    LOG_CALL_REGEX.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = LOG_CALL_REGEX.exec(file.content)) !== null) {
      const argsText = match[1] ?? "";
      if (FORBIDDEN_LOG_TOKEN_REGEX.test(argsText)) {
        errors.push(
          `Potential secret code logging detected in ${file.relativePath}: log statement references sensitive code/hash variable.`,
        );
      }
    }

    if (file.relativePath === "scripts/export-access-codes.ts") {
      if (EXPORT_SCRIPT_WRITE_OR_NETWORK_REGEX.test(file.content)) {
        errors.push(
          "scripts/export-access-codes.ts must stay strictly read-only with no DB writes or external fetch calls.",
        );
      }
    }
  }

  // 3. Ensure docs never contain real secrets from local config.json (checked silently in memory)
  if (!options.customSourceEntries) {
    const configPath = path.join(cwd, "config.json");
    if (existsSync(configPath)) {
      try {
        const parsed = JSON.parse(readFileSync(configPath, "utf8")) as {
          technical_team?: { code?: string };
          teams?: Array<{ code?: string }>;
        };
        const secretsToGuard: Array<{ label: string; value: string }> = [];
        const techCode = parsed.technical_team?.code?.trim();
        if (techCode && techCode.length >= 4) {
          secretsToGuard.push({ label: "technical team code", value: techCode });
        }
        for (const t of parsed.teams ?? []) {
          const teamCode = t.code?.trim();
          if (teamCode && teamCode.length >= 4) {
            secretsToGuard.push({ label: "team access code", value: teamCode });
          }
        }

        const docs = [
          ...collectMarkdownFiles(path.join(cwd, "docs"), cwd),
          ...(existsSync(path.join(cwd, "README.md"))
            ? [
                {
                  relativePath: "README.md",
                  content: readFileSync(path.join(cwd, "README.md"), "utf8"),
                },
              ]
            : []),
        ];

        for (const doc of docs) {
          for (const secret of secretsToGuard) {
            // Match standalone word boundary occurrences in docs so ordinary years/numbers don't collide unnecessarily,
            // while never printing the secret string itself on failure.
            const escaped = secret.value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            const re = new RegExp(`(?<![\\w-])${escaped}(?![\\w-])`);
            if (re.test(doc.content)) {
              errors.push(
                `Documentation file ${doc.relativePath} appears to contain a real ${secret.label} from config.json.`,
              );
            }
          }
        }
      } catch {
        // Ignore malformed local config here; schema validation handles config parsing.
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
  };
}
