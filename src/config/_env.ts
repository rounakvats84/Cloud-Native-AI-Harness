import * as dotenv from "dotenv";
import { z } from "zod";

dotenv.config({ override: true });

function sanitizeEnvValue(value: unknown): unknown {
  if (typeof value !== "string") {
    return value;
  }
  return value.trim().replace(/^["']|["']$/g, "").trim();
}

const sanitizedString = (requiredMessage: string) =>
  z.preprocess(
    sanitizeEnvValue,
    z.string().min(1, requiredMessage)
  );

const optionalEndpoint = z.preprocess((value) => {
  const cleaned = sanitizeEnvValue(value);
  if (typeof cleaned !== "string" || cleaned.length === 0) {
    return undefined;
  }
  return cleaned.replace(/\/+$/, "");
}, z.string().url("R2_ENDPOINT must be a valid URL").optional());

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  MAX_ITERATIONS: z.coerce.number().int().min(1).max(100).default(20),
  SANDBOX_IMAGE: z.string().min(1).default("alpine:3.20"),

  LLM_API_KEY: z.string().min(1, "LLM_API_KEY is required"),
  LLM_BASE_URL: z.string().url("LLM_BASE_URL must be a valid URL"),
  LLM_MODEL: z.string().min(1, "LLM_MODEL is required"),

  R2_ACCOUNT_ID: sanitizedString("R2_ACCOUNT_ID is required").refine(
    (val) => !/https?:\/\/|\/|cloudflarestorage\.com/i.test(val),
    {
      message:
        "R2_ACCOUNT_ID must be the raw Cloudflare Account ID only (do not include https:// or .r2.cloudflarestorage.com)",
    }
  ),
  R2_ENDPOINT: optionalEndpoint,
  R2_ACCESS_KEY_ID: sanitizedString("R2_ACCESS_KEY_ID is required"),
  R2_SECRET_ACCESS_KEY: sanitizedString("R2_SECRET_ACCESS_KEY is required"),
  R2_BUCKET_NAME: sanitizedString("R2_BUCKET_NAME is required"),

  CLERK_PUBLISHABLE_KEY: z.string().min(1, "CLERK_PUBLISHABLE_KEY is required"),
  CLERK_SECRET_KEY: z.string().min(1, "CLERK_SECRET_KEY is required"),
});

export type Env = Readonly<z.infer<typeof envSchema>>;

function loadEnv(): Env {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    console.error("[config] Environment validation failed:");
    for (const issue of parsed.error.issues) {
      const path = issue.path.join(".") || "env";
      console.error(`  - ${path}: ${issue.message}`);
    }
    process.exit(1);
  }
  return Object.freeze(parsed.data);
}

export const env: Env = loadEnv();
