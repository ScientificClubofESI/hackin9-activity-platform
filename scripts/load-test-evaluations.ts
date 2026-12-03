import path from "node:path";
import { loadConfigFromFile } from "../src/lib/config/parse";

interface LoadTestOptions {
  confirm: boolean;
  baseUrl: string;
  count: number;
  durationSeconds: number;
  teamNumber: number | null;
}

const SAMPLE_JUSTIFICATIONS = [
  "[LOADTEST] Solid architecture, clear pitch structure, and convincing demo.",
  "[LOADTEST] Excellente présentation technique, démo fluide et réponses précises.",
  "[LOADTEST] عرض ممتاز وفكرة واضحة مع تنفيذ تقني جيد جدا للفريق.",
  "[LOADTEST] Good problem framing and practical solution, keep refining metrics.",
  "[LOADTEST] Bonne maîtrise du sujet, architecture claire et équipe bien coordonnée.",
];

function parseArgs(argv: string[]): LoadTestOptions {
  let confirm = false;
  let baseUrl = "http://localhost:3000";
  let count = 60;
  let durationSeconds = 15;
  let teamNumber: number | null = null;

  for (const arg of argv) {
    if (arg === "--confirm") confirm = true;
    else if (arg.startsWith("--url=")) baseUrl = arg.slice(6).replace(/\/$/, "");
    else if (arg.startsWith("--count=")) count = Number(arg.slice(8)) || 60;
    else if (arg.startsWith("--duration="))
      durationSeconds = Number(arg.slice(11)) || 15;
    else if (arg.startsWith("--team=")) {
      const parsed = Number(arg.slice(7));
      if (Number.isInteger(parsed) && parsed > 0) teamNumber = parsed;
    }
  }

  return {
    confirm,
    baseUrl,
    count: Math.max(1, Math.min(2000, count)),
    durationSeconds: Math.max(1, Math.min(300, durationSeconds)),
    teamNumber,
  };
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return Math.round(sorted[idx]);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));

  if (!opts.confirm) {
    console.log(
      [
        "Evaluation Load Test Script (dry safety gate — no requests sent).",
        "",
        "Usage:",
        "  npx tsx scripts/load-test-evaluations.ts --confirm [--url=http://localhost:3000] [--count=60] [--duration=15] [--team=1]",
        "",
        "Before running:",
        "  1. Start the app locally (npm run dev or npm run start).",
        "  2. Open an evaluation window in /tech/evaluations (or pass --team=<number>).",
        "  3. Clean up synthetic rows afterwards with: npm run loadtest:cleanup",
      ].join("\n"),
    );
    return;
  }

  const config = loadConfigFromFile(path.resolve(process.cwd(), "config.json"));
  const minScore = config.evaluation.scale.min;
  const maxScore = config.evaluation.scale.max;
  const minLen = config.evaluation.justification.min_length;
  const maxLen = config.evaluation.justification.max_length;

  let targetTeam = opts.teamNumber;
  if (targetTeam === null) {
    const res = await fetch(`${opts.baseUrl}/api/evaluations/current`, {
      cache: "no-store",
    });
    const payload = (await res.json()) as
      | { state: "open"; team: { number: number; name: string } }
      | { state: "closed" };
    if (payload.state !== "open") {
      console.error(
        "No evaluation window is currently open. Open one in /tech/evaluations or pass --team=<number>.",
      );
      process.exit(1);
    }
    targetTeam = payload.team.number;
  }

  console.log(
    `Sending ${opts.count} [LOADTEST] evaluations over ~${opts.durationSeconds}s to ${opts.baseUrl} for team #${targetTeam}...`,
  );

  const latencies: number[] = [];
  const statusCounts = new Map<string, number>();
  const sampleErrors: string[] = [];
  const startAt = Date.now();
  const intervalMs = (opts.durationSeconds * 1000) / opts.count;

  const tasks = Array.from({ length: opts.count }, async (_, index) => {
    const scheduledDelay = Math.max(0, Math.round(index * intervalMs));
    if (scheduledDelay > 0) await sleep(scheduledDelay);

    const scoreSpan = maxScore - minScore + 1;
    const score = minScore + (index % scoreSpan);
    const rawText = SAMPLE_JUSTIFICATIONS[index % SAMPLE_JUSTIFICATIONS.length];
    const justification =
      rawText.length < minLen
        ? rawText.padEnd(minLen, ".")
        : rawText.slice(0, maxLen);

    const t0 = performance.now();
    try {
      const res = await fetch(`${opts.baseUrl}/api/evaluations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamNumber: targetTeam,
          score,
          justification,
        }),
      });
      latencies.push(performance.now() - t0);
      const key = `HTTP ${res.status}`;
      statusCounts.set(key, (statusCounts.get(key) ?? 0) + 1);
      if (!res.ok && sampleErrors.length < 5) {
        const body = await res.text().catch(() => "");
        sampleErrors.push(`${key}: ${body}`);
      }
    } catch (err) {
      latencies.push(performance.now() - t0);
      statusCounts.set("NETWORK_ERROR", (statusCounts.get("NETWORK_ERROR") ?? 0) + 1);
      if (sampleErrors.length < 5) {
        sampleErrors.push(err instanceof Error ? err.message : "Network error");
      }
    }
  });

  await Promise.all(tasks);

  const totalMs = Date.now() - startAt;
  const sortedLatencies = [...latencies].sort((a, b) => a - b);
  const okCount = statusCounts.get("HTTP 201") ?? 0;
  const successRate = ((okCount / opts.count) * 100).toFixed(1);

  console.log("\n=== Load Test Report ===");
  console.log(`Elapsed:       ${totalMs} ms`);
  console.log(`Total sent:    ${opts.count}`);
  console.log(`Success (201): ${okCount} (${successRate}%)`);
  console.log(
    `Latency (ms):  p50=${percentile(sortedLatencies, 50)} p95=${percentile(sortedLatencies, 95)} max=${percentile(sortedLatencies, 100)}`,
  );
  console.log("Status breakdown:");
  for (const [k, v] of statusCounts.entries()) {
    console.log(`  ${k}: ${v}`);
  }
  if (sampleErrors.length > 0) {
    console.log("Sample errors:");
    for (const msg of sampleErrors) console.log(`  - ${msg}`);
  }
  console.log("\nClean up synthetic rows when done: npm run loadtest:cleanup");
}

main().catch((err) => {
  console.error(
    "Load test failed:",
    err instanceof Error ? err.message : "Unknown error",
  );
  process.exit(1);
});
