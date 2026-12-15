import type { ConnectionOptions } from "bullmq";
import * as dotenv from "dotenv";
import { z } from "zod";

dotenv.config();

function sanitizeEnvValue(value: unknown): unknown {
  if (typeof value !== "string") {
    return value;
  }
  return value.trim().replace(/^["']|["']$/g, "").trim();
}

const sanitizedString = (requiredMessage: string) =>
  z.preprocess(sanitizeEnvValue, z.string().min(1, requiredMessage));

const optionalEndpoint = z.preprocess((value) => {
  const cleaned = sanitizeEnvValue(value);
  if (typeof cleaned !== "string" || cleaned.length === 0) {
    return undefined;
  }
  return cleaned.replace(/\/+$/, "");
}, z.string().url("R2_ENDPOINT must be a valid URL").optional());

const envSchema = z.object({
  WORKER_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(32).default(2),
  REDIS_URL: sanitizedString("REDIS_URL is required").default(
    "redis://localhost:6379"
  ),
  QUEUE_NAME: sanitizedString("QUEUE_NAME is required").default(
    "workspace-tasks"
  ),
  ACTIVE_GATE_TTL_MS: z.coerce
    .number()
    .int()
    .min(60_000)
    .max(3_600_000)
    .default(1_200_000),

  MAX_ITERATIONS: z.coerce.number().int().min(1).max(100).default(20),
  MAX_HISTORY_MESSAGES: z.coerce.number().int().min(0).max(100).default(20),
  SANDBOX_IMAGE: z.string().min(1).default("node:26-alpine"),
  COMMAND_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1_000)
    .max(30_000)
    .default(15_000),

  LLM_API_KEY: sanitizedString("LLM_API_KEY is required"),
  LLM_BASE_URL: z.preprocess(
    sanitizeEnvValue,
    z.string().url("LLM_BASE_URL must be a valid URL")
  ),
  LLM_MODEL: sanitizedString("LLM_MODEL is required"),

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

  DATABASE_URL: sanitizedString("DATABASE_URL is required"),
  DIRECT_URL: z.preprocess(sanitizeEnvValue, z.string().optional()),
});

export type Env = Readonly<z.infer<typeof envSchema>>;

function loadEnv(): Env {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    console.error("[worker:config] Environment validation failed:");
    for (const issue of parsed.error.issues) {
      const path = issue.path.join(".") || "env";
      console.error(`  - ${path}: ${issue.message}`);
    }
    process.exit(1);
  }
  return Object.freeze(parsed.data);
}

export const env: Env = loadEnv();

export function parseRedisConnectionOptions(
  redisUrl: string
): ConnectionOptions {
  const parsed = new URL(redisUrl);
  const dbPath = parsed.pathname.replace(/^\//, "");
  const db = dbPath ? Number(dbPath) : undefined;

  return {
    host: parsed.hostname || "localhost",
    port: parsed.port ? Number(parsed.port) : 6379,
    ...(parsed.username ? { username: decodeURIComponent(parsed.username) } : {}),
    ...(parsed.password ? { password: decodeURIComponent(parsed.password) } : {}),
    ...(Number.isInteger(db) ? { db } : {}),
    ...(parsed.protocol === "rediss:" ? { tls: {} } : {}),
    maxRetriesPerRequest: null,
  };
}
