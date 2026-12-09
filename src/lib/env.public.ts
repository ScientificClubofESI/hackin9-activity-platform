import { z } from "zod";

export const optionalSiteUrlSchema = z.preprocess(
  (value) =>
    typeof value === "string" && value.trim() === "" ? undefined : value,
  z.string().trim().url("NEXT_PUBLIC_SITE_URL must be a valid URL").optional(),
);

const publicEnvSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z
    .string()
    .trim()
    .url("NEXT_PUBLIC_SUPABASE_URL must be a valid URL"),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z
    .string()
    .trim()
    .min(1, "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY is required"),
  NEXT_PUBLIC_SITE_URL: optionalSiteUrlSchema,
});

export type PublicEnv = z.infer<typeof publicEnvSchema>;

let cachedPublicEnv: PublicEnv | null = null;

function normalizeHttpUrl(candidate: string, assumeHttps = false): string {
  const trimmed = candidate.trim();
  const withScheme =
    !assumeHttps || /^https?:\/\//i.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;
  const validated = z
    .string()
    .url("Site URL must be a valid URL")
    .parse(withScheme);
  return validated.replace(/\/+$/, "");
}

/**
 * Resolves the public origin for Next.js metadataBase without hardcoding domains.
 * Order: NEXT_PUBLIC_SITE_URL -> Vercel production URL -> Vercel deployment URL -> localhost.
 */
export function resolveSiteUrl(): string {
  const explicit = optionalSiteUrlSchema.parse(process.env.NEXT_PUBLIC_SITE_URL);
  if (explicit) {
    return normalizeHttpUrl(explicit);
  }

  const vercelProd = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  if (vercelProd) {
    return normalizeHttpUrl(vercelProd, true);
  }

  const vercelDeployment = process.env.VERCEL_URL?.trim();
  if (vercelDeployment) {
    return normalizeHttpUrl(vercelDeployment, true);
  }

  return "http://localhost:3000";
}

/**
 * Validates and returns browser-safe Supabase public environment variables.
 * Static property access is required so Next.js inlines NEXT_PUBLIC_* values.
 */
export function getPublicEnv(): PublicEnv {
  if (cachedPublicEnv) {
    return cachedPublicEnv;
  }

  const parsed = publicEnvSchema.safeParse({
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
  });

  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `- ${issue.path.join(".")}: ${issue.message}`)
      .join("\n");
    throw new Error(
      `Invalid or missing public environment variables:\n${details}\nCheck your .env.local file against .env.example.`,
    );
  }

  cachedPublicEnv = parsed.data;
  return cachedPublicEnv;
}
