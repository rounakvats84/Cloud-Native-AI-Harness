import { UnrecoverableError, Worker, type Job } from "bullmq";
import { env, parseRedisConnectionOptions } from "../config";
import { markJobFailed } from "../db";
import { JobCancelledError, publishJobEvent } from "../events";
import type {
  QueueConsumer,
  WorkerStats,
  WorkspaceJobProcessor,
  WorkspaceTaskPayload,
  WorkspaceTaskResult,
} from "./_types";
import { WorkspaceScheduler } from "./_workspaceScheduler";

const CANCELLED_SENTINEL = "__JOB_CANCELLED__";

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
          `[worker] Processing job=${job.id} user=${job.data.userId} workspace=${job.data.workspaceSlug} thread=${job.data.threadId}`
        );

        try {
          const result = await processor(job.data);
          this.completedJobs += 1;
          console.log(
            `[worker] Completed job=${job.id} workspace=${job.data.workspaceSlug} iterations=${result.iterations}`
          );
          return result;
        } catch (err: unknown) {
          if (err instanceof JobCancelledError) {
            console.log(
              `[worker] Cancelled job=${job.id} workspace=${job.data.workspaceSlug}`
            );
            // Prevent BullMQ from retrying cancelled jobs
            throw new UnrecoverableError(CANCELLED_SENTINEL);
          }

          this.failedJobs += 1;
          const message = err instanceof Error ? err.message : String(err);
          console.error(
            `[worker] Failed job=${job.id} workspace=${job.data.workspaceSlug}: ${message}`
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
            job.data.workspaceSlug,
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

    // Handle terminal failures and cancellations cleanly (never promote between retries)
    this.worker.on("failed", (job, err) => {
      if (!job) {
        return;
      }

      const isCancelled =
        err instanceof UnrecoverableError && err.message === CANCELLED_SENTINEL;
      const maxAttempts = job.opts.attempts ?? 1;
      const isTerminal = isCancelled || job.attemptsMade >= maxAttempts;

      if (!isTerminal) {
        return;
      }

      const finishedJobId = job.id ?? job.data.jobId;

      this.trackPromotion(
        (async () => {
          if (!isCancelled) {
            const errorMessage =
              job.failedReason ||
              (err instanceof Error ? err.message : "Workspace task failed.");

            try {
              await markJobFailed(finishedJobId, errorMessage);
            } catch (dbErr: unknown) {
              console.error(
                `[worker] Failed to persist FAILED state for job=${finishedJobId}:`,
                dbErr
              );
            }

            await publishJobEvent({
              type: "job_failed",
              jobId: finishedJobId,
              workspaceSlug: job.data.workspaceSlug,
              threadId: job.data.threadId,
              error: errorMessage,
              timestamp: new Date().toISOString(),
            });
          }

          await this.scheduler.promoteNextForWorkspace(
            job.data.userId,
            job.data.workspaceSlug,
            finishedJobId
          );
        })().catch((promoteErr: unknown) => {
          console.error(
            `[worker] Promotion error after terminal job=${finishedJobId}:`,
            promoteErr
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
