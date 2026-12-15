import { Queue } from "bullmq";
import Redis from "ioredis";
import { env, parseRedisConnectionOptions } from "../config/env";
import type {
  CancelJobParams,
  CancelJobResult,
  EnqueueResult,
  JobState,
  JobStatusResponse,
  QueueProducer,
  WorkspaceTaskPayload,
  WorkspaceTaskResult,
} from "./queueInterface";
import {
  findParkedQueuePosition,
  getActiveGateKey,
  getJobCancelFlagKey,
  getJobControlChannel,
  getJobMetaKey,
  getPendingListKey,
  JOB_CANCEL_FLAG_TTL_SECONDS,
  runAtomicEnqueue,
  runRemoveFromPending,
  runRollbackAfterQueueFailure,
  type ParkedJobMetadata,
} from "./workspaceQueueScripts";

const REDIS_INIT_TIMEOUT_MS = 5_000;

function mapBullState(rawState: string): JobState {
  switch (rawState) {
    case "active":
      return "active";
    case "completed":
      return "completed";
    case "failed":
      return "failed";
    default:
      return "queued";
  }
}

async function pingRedisWithTimeout(
  redis: Redis,
  redisUrl: string
): Promise<void> {
  await Promise.race([
    (async () => {
      if (redis.status === "wait") {
        await redis.connect();
      }
      const pong = await redis.ping();
      if (pong !== "PONG") {
        throw new Error(`Unexpected Redis PING response: ${pong}`);
      }
    })(),
    new Promise<never>((_, reject) =>
      setTimeout(
        () =>
          reject(
            new Error(
              `Timed out connecting to Redis at ${redisUrl}. Ensure Redis is running (docker compose up -d).`
            )
          ),
        REDIS_INIT_TIMEOUT_MS
      )
    ),
  ]);
}

export class BullMQProducer implements QueueProducer {
  private readonly queue: Queue<WorkspaceTaskPayload, WorkspaceTaskResult>;
  private readonly redis: Redis;
  private readonly redisUrl: string;
  private readonly activeGateTtlMs: number;

  constructor(queueName: string, redisUrl: string, activeGateTtlMs: number) {
    this.redisUrl = redisUrl;
    this.activeGateTtlMs = activeGateTtlMs;

    this.redis = new Redis(redisUrl, {
      connectTimeout: REDIS_INIT_TIMEOUT_MS,
      maxRetriesPerRequest: null,
      lazyConnect: true,
    });

    this.queue = new Queue<WorkspaceTaskPayload, WorkspaceTaskResult>(
      queueName,
      {
        connection: parseRedisConnectionOptions(redisUrl),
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
    await pingRedisWithTimeout(this.redis, this.redisUrl);
    await this.queue.waitUntilReady();
  }

  async enqueueWorkspaceTask(
    payload: WorkspaceTaskPayload
  ): Promise<EnqueueResult> {
    const { code, promotedPayload, queuePosition } = await runAtomicEnqueue(
      this.redis,
      payload,
      this.activeGateTtlMs
    );

    if ((code === 1 || code === 2) && promotedPayload) {
      try {
        await this.queue.add("workspace-task", promotedPayload, {
          jobId: promotedPayload.jobId,
        });
      } catch (err: unknown) {
        try {
          const fallbackNext = await runRollbackAfterQueueFailure(
            this.redis,
            promotedPayload.userId,
            promotedPayload.workspaceSlug,
            promotedPayload.jobId,
            code === 1,
            this.activeGateTtlMs
          );
          if (fallbackNext) {
            await this.queue.add("workspace-task", fallbackNext, {
              jobId: fallbackNext.jobId,
            });
          }
        } catch (rollbackErr: unknown) {
          console.error(
            "[api-gateway:queue] Rollback failed after enqueue error:",
            rollbackErr
          );
        }
        throw err;
      }
    }

    return { jobId: payload.jobId, queuePosition };
  }

  async getJobStatus(
    jobId: string,
    userId: string
  ): Promise<JobStatusResponse | null> {
    const job = await this.queue.getJob(jobId);

    if (job) {
      if (job.data.userId !== userId) {
        return null;
      }

      const rawState = await job.getState();
      const status = mapBullState(rawState);

      const response: JobStatusResponse = {
        jobId: String(job.id),
        workspaceId: job.data.workspaceId,
        workspaceSlug: job.data.workspaceSlug,
        threadId: job.data.threadId,
        status,
        createdAt:
          job.data.enqueuedAt || new Date(job.timestamp).toISOString(),
      };

      if (status === "queued") {
        response.queuePosition = 0;
      }

      if (job.processedOn) {
        response.startedAt = new Date(job.processedOn).toISOString();
      }

      if (job.finishedOn) {
        response.finishedAt = new Date(job.finishedOn).toISOString();
      }

      if (status === "completed" && job.returnvalue) {
        response.result = job.returnvalue;
      }

      if (status === "failed") {
        response.error = job.failedReason || "Workspace task failed.";
      }

      return response;
    }

    // Fallback: job may still be parked in Tier 1 (ws:pending) before BullMQ promotion
    const rawMeta = await this.redis.get(getJobMetaKey(jobId));
    if (!rawMeta) {
      return null;
    }

    let meta: ParkedJobMetadata;
    try {
      meta = JSON.parse(rawMeta) as ParkedJobMetadata;
    } catch {
      return null;
    }

    if (meta.userId !== userId) {
      return null;
    }

    const queuePosition = await findParkedQueuePosition(
      this.redis,
      meta.userId,
      meta.workspaceSlug,
      meta.jobId
    );

    return {
      jobId: meta.jobId,
      workspaceId: meta.workspaceId,
      workspaceSlug: meta.workspaceSlug,
      threadId: meta.threadId,
      status: "queued",
      createdAt: meta.createdAt,
      ...(queuePosition !== undefined ? { queuePosition } : {}),
    };
  }

  async cancelJob(params: CancelJobParams): Promise<CancelJobResult> {
    const { jobId, userId, workspaceSlug } = params;

    // 1. Check if parked in Tier 1 (ws:pending) and atomically remove it
    const removedFromPending = await runRemoveFromPending(
      this.redis,
      userId,
      workspaceSlug,
      jobId
    );
    if (removedFromPending) {
      return { state: "cancelled" };
    }

    // 2. Check if queued (not yet active) in BullMQ
    const job = await this.queue.getJob(jobId);
    if (job && job.data.userId === userId) {
      const state = await job.getState();
      if (
        state === "waiting" ||
        state === "delayed" ||
        state === "prioritized" ||
        state === "waiting-children"
      ) {
        try {
          await job.remove();

          // Promote any parked job waiting behind this cancelled BullMQ job
          const nextPayload = await runRollbackAfterQueueFailure(
            this.redis,
            userId,
            workspaceSlug,
            jobId,
            true,
            this.activeGateTtlMs
          );
          if (nextPayload) {
            await this.queue.add("workspace-task", nextPayload, {
              jobId: nextPayload.jobId,
            });
          }

          return { state: "cancelled" };
        } catch {
          // Race: a worker acquired the job lock right before remove(); fall through to live cancel
        }
      }
    }

    // 3. Actively running (or transitioning to active): set cancel flag + publish control signal
    await this.redis.set(
      getJobCancelFlagKey(jobId),
      "1",
      "EX",
      JOB_CANCEL_FLAG_TTL_SECONDS
    );
    await this.redis.publish(getJobControlChannel(jobId), "cancel");

    return { state: "cancelling" };
  }

  async isWorkspaceBusy(
    userId: string,
    workspaceSlug: string
  ): Promise<boolean> {
    const activeKey = getActiveGateKey(userId, workspaceSlug);
    const pendingKey = getPendingListKey(userId, workspaceSlug);
    const [activeExists, pendingLen] = await Promise.all([
      this.redis.exists(activeKey),
      this.redis.llen(pendingKey),
    ]);
    return activeExists > 0 || pendingLen > 0;
  }

  async close(): Promise<void> {
    await this.queue.close();
    try {
      await this.redis.quit();
    } catch {
      this.redis.disconnect();
    }
  }
}

export const queueProducer: QueueProducer = new BullMQProducer(
  env.QUEUE_NAME,
  env.REDIS_URL,
  env.ACTIVE_GATE_TTL_MS
);
