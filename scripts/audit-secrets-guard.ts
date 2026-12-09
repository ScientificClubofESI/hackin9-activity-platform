import { runRepoSecretsGuard } from "../src/lib/security/secretsGuard";

const result = runRepoSecretsGuard();

if (!result.ok) {
  console.error("SECURITY GUARD FAILED:");
  for (const err of result.errors) {
    console.error(`- ${err}`);
  }
  process.exit(1);
}

console.log(
  "Secrets guard passed: export paths/filenames are git-ignored and no secret code leaks were detected.",
);
