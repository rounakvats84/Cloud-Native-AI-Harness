import { Queue } from "bullmq";
import Redis from "ioredis";
import { env, parseRedisConnectionOptions } from "../config/env";
import type {
  JobState,
  JobStatusResponse,
  QueueProducer,
  WorkspaceTaskPayload,
  WorkspaceTaskResult,
} from "./queueInterface";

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

async function pingRedisWithTimeout(redisUrl: string): Promise<void> {
  const probe = new Redis(redisUrl, {
    connectTimeout: REDIS_INIT_TIMEOUT_MS,
    maxRetriesPerRequest: 1,
    retryStrategy: () => null,
    lazyConnect: true,
  });

  try {
    await Promise.race([
      (async () => {
        await probe.connect();
        const pong = await probe.ping();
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
  } finally {
    probe.disconnect();
  }
}

export class BullMQProducer implements QueueProducer {
  private readonly queue: Queue<WorkspaceTaskPayload, WorkspaceTaskResult>;
  private readonly redisUrl: string;

  constructor(queueName: string, redisUrl: string) {
    this.redisUrl = redisUrl;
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
            age: 86_400, // Retain completed job results for 24h for polling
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
    await pingRedisWithTimeout(this.redisUrl);
    await this.queue.waitUntilReady();
  }

  async enqueueWorkspaceTask(
    payload: WorkspaceTaskPayload
  ): Promise<{ jobId: string }> {
    const job = await this.queue.add("run-workspace", payload);
    return { jobId: String(job.id) };
  }

  async getJobStatus(
    jobId: string,
    userId: string
  ): Promise<JobStatusResponse | null> {
    const job = await this.queue.getJob(jobId);

    // Enforce strict cross-user job isolation
    if (!job || job.data.userId !== userId) {
      return null;
    }

    const rawState = await job.getState();
    const status = mapBullState(rawState);

    const response: JobStatusResponse = {
      jobId: String(job.id),
      workspaceId: job.data.workspaceId,
      status,
      createdAt:
        job.data.enqueuedAt || new Date(job.timestamp).toISOString(),
    };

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

  async close(): Promise<void> {
    await this.queue.close();
  }
}

export const queueProducer: QueueProducer = new BullMQProducer(
  env.QUEUE_NAME,
  env.REDIS_URL
);
