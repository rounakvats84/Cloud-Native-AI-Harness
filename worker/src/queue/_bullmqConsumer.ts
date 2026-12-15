import { Worker, type Job } from "bullmq";
import { env, parseRedisConnectionOptions } from "../config";
import type {
  QueueConsumer,
  WorkerStats,
  WorkspaceJobProcessor,
  WorkspaceTaskPayload,
  WorkspaceTaskResult,
} from "./_types";
import { WorkspaceScheduler } from "./_workspaceScheduler";

export class BullMQWorkerConsumer implements QueueConsumer {
  private readonly worker: Worker<WorkspaceTaskPayload, WorkspaceTaskResult>;
  private readonly scheduler: WorkspaceScheduler;
  private readonly pendingPromotions = new Set<Promise<void>>();
  private isRunning = false;
  private activeJobs = 0;
  private completedJobs = 0;
  private failedJobs = 0;

  constructor(processor: WorkspaceJobProcessor) {
    this.scheduler = new WorkspaceScheduler();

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

    // Promote next parked job strictly on terminal completion
    this.worker.on("completed", (job) => {
      const finishedJobId = job.id ?? job.data.jobId;
      this.trackPromotion(
        this.scheduler
          .promoteNextForWorkspace(
            job.data.userId,
            job.data.workspaceId,
            finishedJobId
          )
          .then(() => undefined)
          .catch((err: unknown) => {
            console.error(
              `[worker] Promotion error after completed job=${finishedJobId}:`,
              err
            );
          })
      );
    });

    // Promote next parked job ONLY on permanent failure (never between retry attempts)
    this.worker.on("failed", (job) => {
      if (!job) {
        return;
      }
      const maxAttempts = job.opts.attempts ?? 1;
      if (job.attemptsMade < maxAttempts) {
        return;
      }

      const finishedJobId = job.id ?? job.data.jobId;
      this.trackPromotion(
        this.scheduler
          .promoteNextForWorkspace(
            job.data.userId,
            job.data.workspaceId,
            finishedJobId
          )
          .then(() => undefined)
          .catch((err: unknown) => {
            console.error(
              `[worker] Promotion error after terminally failed job=${finishedJobId}:`,
              err
            );
          })
      );
    });

    this.worker.on("error", (err) => {
      console.error("[worker] BullMQ worker error:", err);
    });
  }

  private trackPromotion(promise: Promise<void>): void {
    this.pendingPromotions.add(promise);
    void promise.finally(() => {
      this.pendingPromotions.delete(promise);
    });
  }

  async start(): Promise<void> {
    await this.scheduler.init();
    await this.worker.waitUntilReady();
    this.isRunning = true;
  }

  async stop(): Promise<void> {
    this.isRunning = false;
    await this.worker.close();
    if (this.pendingPromotions.size > 0) {
      await Promise.allSettled(Array.from(this.pendingPromotions));
    }
    await this.scheduler.close();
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
