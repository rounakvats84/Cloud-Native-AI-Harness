import { Worker, type Job } from "bullmq";
import { env, parseRedisConnectionOptions } from "../config";
import type {
  QueueConsumer,
  WorkerStats,
  WorkspaceJobProcessor,
  WorkspaceTaskPayload,
  WorkspaceTaskResult,
} from "./_types";

export class BullMQWorkerConsumer implements QueueConsumer {
  private readonly worker: Worker<WorkspaceTaskPayload, WorkspaceTaskResult>;
  private isRunning = false;
  private activeJobs = 0;
  private completedJobs = 0;
  private failedJobs = 0;

  constructor(processor: WorkspaceJobProcessor) {
    this.worker = new Worker<WorkspaceTaskPayload, WorkspaceTaskResult>(
      env.QUEUE_NAME,
      async (job: Job<WorkspaceTaskPayload, WorkspaceTaskResult>) => {
        this.activeJobs += 1;
        console.log(
          `[worker] Processing job=${job.id} user=${job.data.userId} workspace=${job.data.workspaceId}`
        );

        try {
          const result = await processor(job.data);
          this.completedJobs += 1;
          console.log(
            `[worker] Completed job=${job.id} workspace=${job.data.workspaceId} iterations=${result.iterations}`
          );
          return result;
        } catch (err: unknown) {
          this.failedJobs += 1;
          const message = err instanceof Error ? err.message : String(err);
          console.error(
            `[worker] Failed job=${job.id} workspace=${job.data.workspaceId}: ${message}`
          );
          throw err;
        } finally {
          this.activeJobs = Math.max(0, this.activeJobs - 1);
        }
      },
      {
        connection: parseRedisConnectionOptions(env.REDIS_URL),
        concurrency: env.WORKER_CONCURRENCY,
        lockDuration: 120_000,
        stalledInterval: 60_000,
      }
    );

    this.worker.on("error", (err) => {
      console.error("[worker] BullMQ worker error:", err);
    });
  }

  async start(): Promise<void> {
    await this.worker.waitUntilReady();
    this.isRunning = true;
  }

  async stop(): Promise<void> {
    this.isRunning = false;
    await this.worker.close();
  }

  getStats(): WorkerStats {
    return {
      isRunning: this.isRunning,
      activeJobs: this.activeJobs,
      completedJobs: this.completedJobs,
      failedJobs: this.failedJobs,
    };
  }
}

export function createWorkerConsumer(
  processor: WorkspaceJobProcessor
): QueueConsumer {
  return new BullMQWorkerConsumer(processor);
}
