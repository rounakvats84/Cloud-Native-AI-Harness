import type { NextFunction, Request, Response } from "express";
import Redis from "ioredis";
import { env } from "../config/env";

const REDIS_INIT_TIMEOUT_MS = 5_000;

/**
 * Atomic fixed-window counter with millisecond TTL.
 * KEYS[1]: ratelimit:run:{userId}
 * ARGV[1]: windowMs
 * Returns: [currentCount, remainingTtlMs]
 */
const RATE_LIMIT_LUA = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('PEXPIRE', KEYS[1], tonumber(ARGV[1]))
end
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], tonumber(ARGV[1]))
  ttl = tonumber(ARGV[1])
end
return { current, ttl }
`;

let rateLimitRedis: Redis | null = null;

function getRateLimitClient(): Redis {
  if (!rateLimitRedis) {
    rateLimitRedis = new Redis(env.REDIS_URL, {
      connectTimeout: REDIS_INIT_TIMEOUT_MS,
      maxRetriesPerRequest: null,
      lazyConnect: true,
    });
  }
  return rateLimitRedis;
}

export async function initRateLimiter(): Promise<void> {
  const client = getRateLimitClient();
  if (client.status === "wait") {
    await client.connect();
  }
}

export async function closeRateLimiter(): Promise<void> {
  if (!rateLimitRedis) return;
  const client = rateLimitRedis;
  rateLimitRedis = null;
  try {
    await client.quit();
  } catch {
    client.disconnect();
  }
}

export async function runRateLimiter(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const userId = req.auth?.userId;
  if (!userId) {
    next();
    return;
  }

  const windowMs = env.RATE_LIMIT_WINDOW_MS;
  const maxRuns = env.RATE_LIMIT_MAX_RUNS;
  const key = `ratelimit:run:${userId}`;

  try {
    const client = getRateLimitClient();
    const [rawCount, rawTtl] = (await client.eval(
      RATE_LIMIT_LUA,
      1,
      key,
      String(windowMs)
    )) as [number, number];

    const count = Number(rawCount);
    const ttlMs = Math.max(0, Number(rawTtl));
    const remaining = Math.max(0, maxRuns - count);
    const resetEpochSec = Math.ceil((Date.now() + ttlMs) / 1000);

    res.setHeader("X-RateLimit-Limit", String(maxRuns));
    res.setHeader("X-RateLimit-Remaining", String(remaining));
    res.setHeader("X-RateLimit-Reset", String(resetEpochSec));

    if (count > maxRuns) {
      const retryAfterSec = Math.max(1, Math.ceil(ttlMs / 1000));
      res.setHeader("Retry-After", String(retryAfterSec));
      res.status(429).json({
        error: `Rate limit exceeded: max ${maxRuns} runs per ${Math.round(windowMs / 1000)}s.`,
        retryAfterSeconds: retryAfterSec,
      });
      return;
    }

    next();
  } catch (err: unknown) {
    next(err);
  }
}
