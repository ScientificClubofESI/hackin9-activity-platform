import fs from "node:fs";
import path from "node:path";
import { hackinConfigSchema, type HackinConfig } from "./schema";

export function parseAndValidateConfig(rawJson: unknown): HackinConfig {
  const result = hackinConfigSchema.safeParse(rawJson);
  if (!result.success) {
    const formatted = result.error.issues
      .map((issue) => {
        const location = issue.path.length > 0 ? issue.path.join(".") : "(root)";
        return `- ${location}: ${issue.message}`;
      })
      .join("\n");
    throw new Error(`Invalid config.json:\n${formatted}`);
  }
  return result.data;
}

export function loadConfigFromFile(
  configPath = path.resolve(process.cwd(), "config.json"),
): HackinConfig {
  if (!fs.existsSync(/*turbopackIgnore: true*/ configPath)) {
    throw new Error(
      `Configuration file not found at "${configPath}". Create /config.json at the project root.`,
    );
  }

  let parsed: unknown;
  try {
    const raw = fs.readFileSync(/*turbopackIgnore: true*/ configPath, "utf8");
    parsed = JSON.parse(raw);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to parse "${configPath}" as JSON: ${message}`);
  }

  return parseAndValidateConfig(parsed);
}
