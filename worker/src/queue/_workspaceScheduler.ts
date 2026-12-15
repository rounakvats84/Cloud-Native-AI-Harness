import { Queue } from "bullmq";
import Redis from "ioredis";
import { env, parseRedisConnectionOptions } from "../config";
import type { WorkspaceTaskPayload, WorkspaceTaskResult } from "./_types";

const PENDING_PREFIX = "ws:pending:";
const ORPHAN_RECOVERY_INTERVAL_MS = 60_000;
const REDIS_INIT_TIMEOUT_MS = 5_000;

function getActiveGateKey(userId: string, workspaceId: string): string {
  return `ws:active:${userId}:${workspaceId}`;
}

function getPendingListKey(userId: string, workspaceId: string): string {
  return `${PENDING_PREFIX}${userId}:${workspaceId}`;
}

/**
 * Atomic Promote-Next Lua Script (executed on terminal completion or terminal failure)
 *
 * KEYS:
 *   [1] ws:active:{userId}:{workspaceId}
 *   [2] ws:pending:{userId}:{workspaceId}
 *
 * ARGV:
 *   [1] finishedJobId
 *   [2] activeTtlMs
 */
const PROMOTE_NEXT_LUA_SCRIPT = `
local nextRaw = redis.call('LPOP', KEYS[2])
if nextRaw then
  local nextJob = cjson.decode(nextRaw)
  redis.call('SET', KEYS[1], nextJob.jobId, 'PX', tonumber(ARGV[2]))
  return nextRaw
end

if redis.call('GET', KEYS[1]) == ARGV[1] then
  redis.call('DEL', KEYS[1])
end
return nil
`;

/**
 * Atomic Orphan-Recovery Lua Script:
 * Only promotes the head of ws:pending if ws:active does NOT exist,
 * making concurrent orphan sweeps across multiple workers completely race-free.
 *
 * KEYS:
 *   [1] ws:active:{userId}:{workspaceId}
 *   [2] ws:pending:{userId}:{workspaceId}
 *
 * ARGV:
 *   [1] activeTtlMs
 */
const RECOVER_ORPHAN_LUA_SCRIPT = `
if redis.call('EXISTS', KEYS[1]) == 0 then
  local nextRaw = redis.call('LPOP', KEYS[2])
  if nextRaw then
    local nextJob = cjson.decode(nextRaw)
    redis.call('SET', KEYS[1], nextJob.jobId, 'PX', tonumber(ARGV[1]))
    return nextRaw
  end
end
return nil
`;

const RELEASE_ACTIVE_IF_MATCH_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`;

export class WorkspaceScheduler {
  private readonly redis: Redis;
  private readonly promotionQueue: Queue<
    WorkspaceTaskPayload,
    WorkspaceTaskResult
  >;
  private readonly activeGateTtlMs: number;
  private orphanSweepTimer: NodeJS.Timeout | null = null;
  private closed = false;

  constructor() {
    this.activeGateTtlMs = env.ACTIVE_GATE_TTL_MS;

    this.redis = new Redis(env.REDIS_URL, {
      connectTimeout: REDIS_INIT_TIMEOUT_MS,
      maxRetriesPerRequest: null,
      lazyConnect: true,
    });

    this.promotionQueue = new Queue<WorkspaceTaskPayload, WorkspaceTaskResult>(
      env.QUEUE_NAME,
      {
        connection: parseRedisConnectionOptions(env.REDIS_URL),
        defaultJobOptions: {
          attempts: 3,
          backoff: {
            type: "exponential",
            delay: 2_000,
          },
          removeOnComplete: {
            age: 86_400,
            count: 1_000,
          },
          removeOnFail: {
            age: 86_400,
            count: 1_000,
          },
        },
      }
    );
  }

  async init(): Promise<void> {
    if (this.redis.status === "wait") {
      await this.redis.connect();
    }
    await this.promotionQueue.waitUntilReady();

    // Run immediate self-healing orphan recovery on startup, then every 60s
    await this.recoverOrphanedWorkspaces();
    this.orphanSweepTimer = setInterval(() => {
      void this.recoverOrphanedWorkspaces().catch((err: unknown) => {
        console.error("[worker:scheduler] Orphan sweep error:", err);
      });
    }, ORPHAN_RECOVERY_INTERVAL_MS);
    this.orphanSweepTimer.unref();
  }

  private async enqueuePromotedJob(
    payload: WorkspaceTaskPayload
  ): Promise<void> {
    try {
      await this.promotionQueue.add("workspace-task", payload, {
        jobId: payload.jobId,
      });
    } catch (err: unknown) {
      // If BullMQ rejects/fails, release the active gate so orphan sweep or next request can recover
      const activeKey = getActiveGateKey(payload.userId, payload.workspaceId);
      await this.redis
        .eval(RELEASE_ACTIVE_IF_MATCH_LUA, 1, activeKey, payload.jobId)
        .catch(() => undefined);
      throw err;
    }
  }

  async promoteNextForWorkspace(
    userId: string,
    workspaceId: string,
    finishedJobId: string
  ): Promise<string | null> {
    if (this.closed) {
      return null;
    }

    const activeKey = getActiveGateKey(userId, workspaceId);
    const pendingKey = getPendingListKey(userId, workspaceId);

    const nextRaw = (await this.redis.eval(
      PROMOTE_NEXT_LUA_SCRIPT,
      2,
      activeKey,
      pendingKey,
      finishedJobId,
      String(this.activeGateTtlMs)
    )) as string | null;

    if (!nextRaw) {
      return null;
    }

    const nextPayload = JSON.parse(nextRaw) as WorkspaceTaskPayload;
    await this.enqueuePromotedJob(nextPayload);
    console.log(
      `[worker:scheduler] Promoted next job=${nextPayload.jobId} for user=${userId} workspace=${workspaceId}`
    );
    return nextPayload.jobId;
  }

  async recoverOrphanedWorkspaces(): Promise<number> {
    if (this.closed) {
      return 0;
    }

    let cursor = "0";
    let recoveredCount = 0;

    do {
      const [nextCursor, keys] = await this.redis.scan(
        cursor,
        "MATCH",
        `${PENDING_PREFIX}*`,
        "COUNT",
        100
      );
      cursor = nextCursor;

      for (const pendingKey of keys) {
        const suffix = pendingKey.slice(PENDING_PREFIX.length);
        const activeKey = `ws:active:${suffix}`;

        const recoveredRaw = (await this.redis.eval(
          RECOVER_ORPHAN_LUA_SCRIPT,
          2,
          activeKey,
          pendingKey,
          String(this.activeGateTtlMs)
        )) as string | null;

        if (recoveredRaw) {
          const payload = JSON.parse(recoveredRaw) as WorkspaceTaskPayload;
          await this.enqueuePromotedJob(payload);
          recoveredCount += 1;
          console.log(
            `[worker:scheduler] Recovered orphaned job=${payload.jobId} for workspace=${payload.workspaceId}`
          );
        }
      }
    } while (cursor !== "0" && !this.closed);

    return recoveredCount;
  }

  async close(): Promise<void> {
    this.closed = true;
    if (this.orphanSweepTimer) {
      clearInterval(this.orphanSweepTimer);
      this.orphanSweepTimer = null;
    }
    await this.promotionQueue.close();
    try {
      await this.redis.quit();
    } catch {
      this.redis.disconnect();
    }
  }
}
