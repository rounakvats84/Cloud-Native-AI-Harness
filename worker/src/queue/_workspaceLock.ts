import crypto from "crypto";
import Redis from "ioredis";
import { env } from "../config";
import type { WorkspaceLockHandle } from "./_types";

const LOCK_TTL_MS = 15 * 60 * 1000; // 15 minutes
const LOCK_WAIT_TIMEOUT_MS = 15_000; // Wait up to 15s before yielding to BullMQ backoff
const LOCK_POLL_MIN_MS = 400;
const LOCK_POLL_MAX_MS = 900;
const REDIS_INIT_TIMEOUT_MS = 5_000;

const UNLOCK_LUA_SCRIPT = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end
`;

export class WorkspaceLockedError extends Error {
  constructor(userId: string, workspaceId: string) {
    super(
      `Workspace "${workspaceId}" for user "${userId}" is currently locked by another worker.`
    );
    this.name = "WorkspaceLockedError";
  }
}

let lockRedisClient: Redis | null = null;

function getLockClient(): Redis {
  if (!lockRedisClient) {
    lockRedisClient = new Redis(env.REDIS_URL, {
      maxRetriesPerRequest: null,
      lazyConnect: true,
    });
  }
  return lockRedisClient;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function initWorkspaceLock(): Promise<void> {
  const client = getLockClient();

  await Promise.race([
    (async () => {
      if (client.status === "wait") {
        await client.connect();
      }
      const pong = await client.ping();
      if (pong !== "PONG") {
        throw new Error(`Unexpected Redis PING response: ${pong}`);
      }
    })(),
    new Promise<never>((_, reject) =>
      setTimeout(
        () =>
          reject(
            new Error(
              `Timed out connecting to Redis at ${env.REDIS_URL}. Ensure Redis is running (docker compose up -d).`
            )
          ),
        REDIS_INIT_TIMEOUT_MS
      )
    ),
  ]);
}

export async function closeWorkspaceLock(): Promise<void> {
  if (!lockRedisClient) {
    return;
  }
  const client = lockRedisClient;
  lockRedisClient = null;
  try {
    await client.quit();
  } catch {
    client.disconnect();
  }
}

export async function acquireWorkspaceLock(
  userId: string,
  workspaceId: string
): Promise<WorkspaceLockHandle> {
  const client = getLockClient();
  const key = `lock:workspace:${userId}:${workspaceId}`;
  const token = crypto.randomUUID();
  const deadline = Date.now() + LOCK_WAIT_TIMEOUT_MS;

  while (true) {
    const acquired = await client.set(key, token, "PX", LOCK_TTL_MS, "NX");
    if (acquired === "OK") {
      let released = false;
      return {
        key,
        async release(): Promise<void> {
          if (released) {
            return;
          }
          released = true;
          try {
            await client.eval(UNLOCK_LUA_SCRIPT, 1, key, token);
          } catch (err: unknown) {
            console.error(`[worker:lock] Failed to release lock ${key}:`, err);
          }
        },
      };
    }

    if (Date.now() >= deadline) {
      throw new WorkspaceLockedError(userId, workspaceId);
    }

    const jitterMs =
      LOCK_POLL_MIN_MS +
      Math.floor(Math.random() * (LOCK_POLL_MAX_MS - LOCK_POLL_MIN_MS));
    await sleep(jitterMs);
  }
}
