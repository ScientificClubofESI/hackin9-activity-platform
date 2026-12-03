import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import dotenv from "dotenv";

dotenv.config({ path: ".env.local", quiet: true });

const STATIC_DIR = path.join(process.cwd(), ".next", "static");

if (!existsSync(STATIC_DIR)) {
  console.error(
    "Bundle audit failed: .next/static does not exist. Run `npm run build` first.",
  );
  process.exit(1);
}

function collectFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      results.push(...collectFiles(full));
    } else if (/\.(js|mjs|cjs|css|json)$/i.test(entry)) {
      results.push(full);
    }
  }
  return results;
}

const forbiddenPatterns: Array<{ label: string; regex: RegExp }> = [
  {
    label: "Supabase secret key literal (sb_secret_...)",
    regex: /sb_secret_[A-Za-z0-9_-]{8,}/,
  },
  { label: "Env key SUPABASE_SECRET_KEY", regex: /\bSUPABASE_SECRET_KEY\b/ },
  { label: "Env key SESSION_SECRET", regex: /\bSESSION_SECRET\b/ },
  { label: "Env key DATABASE_URL", regex: /\bDATABASE_URL\b/ },
];

for (const envName of [
  "SUPABASE_SECRET_KEY",
  "SESSION_SECRET",
  "DATABASE_URL",
] as const) {
  const val = process.env[envName]?.trim();
  if (val && val.length >= 8) {
    const escaped = val.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    forbiddenPatterns.push({
      label: `Runtime secret value for ${envName}`,
      regex: new RegExp(escaped),
    });
  }
}

const files = collectFiles(STATIC_DIR);
const findings: Array<{ file: string; label: string }> = [];

for (const file of files) {
  const content = readFileSync(file, "utf8");
  for (const pattern of forbiddenPatterns) {
    if (pattern.regex.test(content)) {
      findings.push({
        file: path.relative(process.cwd(), file),
        label: pattern.label,
      });
    }
  }
}

if (findings.length > 0) {
  console.error("SECURITY AUDIT FAILED — Secret material detected in client bundle:");
  for (const item of findings) {
    console.error(`- ${item.label} found in ${item.file}`);
  }
  process.exit(1);
}

console.log(
  `Bundle audit passed: scanned ${files.length} files in .next/static — 0 secret leaks detected.`,
);
