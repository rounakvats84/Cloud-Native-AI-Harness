import { Queue } from "bullmq";
import Redis from "ioredis";
import { env, parseRedisConnectionOptions } from "../config";
import { reconcileStaleJobs } from "../db";
import type { WorkspaceTaskPayload, WorkspaceTaskResult } from "./_types";

const PENDING_PREFIX = "ws:pending:";
const ORPHAN_RECOVERY_INTERVAL_MS = 60_000;
const REDIS_INIT_TIMEOUT_MS = 5_000;

function getActiveGateKey(userId: string, workspaceSlug: string): string {
  return `ws:active:${userId}:${workspaceSlug}`;
}

function getPendingListKey(userId: string, workspaceSlug: string): string {
  return `${PENDING_PREFIX}${userId}:${workspaceSlug}`;
}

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

    // Run immediate orphan & stale-job reconciliation on startup, then every 60s
    await this.runMaintenanceSweep();
    this.orphanSweepTimer = setInterval(() => {
      void this.runMaintenanceSweep().catch((err: unknown) => {
        console.error("[worker:scheduler] Maintenance sweep error:", err);
      });
    }, ORPHAN_RECOVERY_INTERVAL_MS);
    this.orphanSweepTimer.unref();
  }

  private async runMaintenanceSweep(): Promise<void> {
    await this.recoverOrphanedWorkspaces();
    await reconcileStaleJobs(
      {
        isJobActiveInQueue: (jobId) => this.isJobActiveInQueue(jobId),
        isJobInQueueOrPending: (jobId, userId, workspaceSlug) =>
          this.isJobInQueueOrPending(jobId, userId, workspaceSlug),
      },
      this.activeGateTtlMs
    );
  }

  private async isJobActiveInQueue(jobId: string): Promise<boolean> {
    const job = await this.promotionQueue.getJob(jobId);
    if (!job) {
      return false;
    }
    const state = await job.getState();
    return state === "active";
  }

  private async isJobInQueueOrPending(
    jobId: string,
    userId: string,
    workspaceSlug: string
  ): Promise<boolean> {
    const job = await this.promotionQueue.getJob(jobId);
    if (job) {
      return true;
    }

    const activeJobId = await this.redis.get(
      getActiveGateKey(userId, workspaceSlug)
    );
    if (activeJobId === jobId) {
      return true;
    }

    const pendingItems = await this.redis.lrange(
      getPendingListKey(userId, workspaceSlug),
      0,
      -1
    );
    for (const raw of pendingItems) {
      try {
        const parsed = JSON.parse(raw) as { jobId?: string };
        if (parsed.jobId === jobId) {
          return true;
        }
      } catch {
        // ignore malformed entry
      }
    }
    return false;
  }

  private async enqueuePromotedJob(
    payload: WorkspaceTaskPayload
  ): Promise<void> {
    try {
      await this.promotionQueue.add("workspace-task", payload, {
        jobId: payload.jobId,
      });
    } catch (err: unknown) {
      const activeKey = getActiveGateKey(payload.userId, payload.workspaceSlug);
      await this.redis
        .eval(RELEASE_ACTIVE_IF_MATCH_LUA, 1, activeKey, payload.jobId)
        .catch(() => undefined);
      throw err;
    }
  }

  async promoteNextForWorkspace(
    userId: string,
    workspaceSlug: string,
    finishedJobId: string
  ): Promise<string | null> {
    if (this.closed) {
      return null;
    }

    const activeKey = getActiveGateKey(userId, workspaceSlug);
    const pendingKey = getPendingListKey(userId, workspaceSlug);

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
      `[worker:scheduler] Promoted next job=${nextPayload.jobId} for user=${userId} workspace=${workspaceSlug}`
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
            `[worker:scheduler] Recovered orphaned job=${payload.jobId} for workspace=${payload.workspaceSlug}`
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
