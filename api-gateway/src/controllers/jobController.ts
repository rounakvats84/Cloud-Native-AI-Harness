import type { NextFunction, Request, Response } from "express";
import { JobStatus, prisma } from "../db/prisma";
import {
  isTerminalEventType,
  publishJobEvent,
  subscribeJobEvents,
  writeSseEvent,
  type JobStreamEventPayload,
} from "../events/jobStreamSubscriber";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  UnauthorizedError,
} from "../middleware/errorHandler";
import { queueProducer } from "../queue/bullmqProducer";
import type {
  JobState,
  JobStatusResponse,
  ToolTraceEntry,
  WorkspaceTaskResult,
} from "../queue/queueInterface";

const SSE_HEARTBEAT_MS = 15_000;

function mapDbStatus(status: JobStatus): JobState {
  switch (status) {
    case JobStatus.ACTIVE:
      return "active";
    case JobStatus.COMPLETED:
      return "completed";
    case JobStatus.FAILED:
      return "failed";
    case JobStatus.CANCELLED:
      return "cancelled";
    default:
      return "queued";
  }
}

function isDbTerminal(status: JobStatus): boolean {
  return (
    status === JobStatus.COMPLETED ||
    status === JobStatus.FAILED ||
    status === JobStatus.CANCELLED
  );
}

function buildResultFromDbJob(dbJob: {
  workspaceId: string;
  threadId: string | null;
  sandboxId: string | null;
  hydratedFromStorage: boolean | null;
  answer: string | null;
  iterations: number | null;
  stoppedReason: string | null;
  trace: unknown;
  files: string[];
  promptTokens: number | null;
  completionTokens: number | null;
  finishedAt: Date | null;
  createdAt: Date;
  workspace: { slug: string };
}): WorkspaceTaskResult {
  return {
    workspaceId: dbJob.workspaceId,
    workspaceSlug: dbJob.workspace.slug,
    threadId: dbJob.threadId ?? "",
    sandboxId: dbJob.sandboxId ?? "",
    hydratedFromStorage: dbJob.hydratedFromStorage ?? false,
    answer: dbJob.answer ?? "",
    iterations: dbJob.iterations ?? 0,
    stoppedReason:
      dbJob.stoppedReason === "max_iterations"
        ? "max_iterations"
        : "completed",
    trace: Array.isArray(dbJob.trace)
      ? (dbJob.trace as unknown as ToolTraceEntry[])
      : [],
    files: dbJob.files,
    promptTokens: dbJob.promptTokens ?? 0,
    completionTokens: dbJob.completionTokens ?? 0,
    completedAt: (dbJob.finishedAt ?? dbJob.createdAt).toISOString(),
  };
}

function requireJobParams(req: Request): { userId: string; jobId: string } {
  const userId = req.auth?.userId;
  if (!userId) {
    throw new UnauthorizedError();
  }
  const rawJobId = req.params.jobId;
  const jobId = typeof rawJobId === "string" ? rawJobId.trim() : "";
  if (!jobId) {
    throw new BadRequestError("jobId is required.");
  }
  return { userId, jobId };
}

export async function getJob(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { userId, jobId } = requireJobParams(req);

    // 1. Check live Redis/BullMQ state (includes parked queuePosition)
    const liveStatus = await queueProducer.getJobStatus(jobId, userId);

    // 2. Check durable Neon Postgres record (always enforces userId ownership)
    const dbJob = await prisma.job.findFirst({
      where: { id: jobId, userId },
      include: {
        workspace: {
          select: { slug: true },
        },
      },
    });

    if (!liveStatus && !dbJob) {
      throw new NotFoundError(`Job "${jobId}" not found.`);
    }

    // Prefer live Redis state while job is non-terminal in DB
    if (
      liveStatus &&
      (liveStatus.status === "queued" || liveStatus.status === "active") &&
      (!dbJob || !isDbTerminal(dbJob.status))
    ) {
      res.status(200).json({
        ...liveStatus,
        workspaceSlug: liveStatus.workspaceSlug ?? dbJob?.workspace.slug,
        threadId: liveStatus.threadId ?? dbJob?.threadId,
      });
      return;
    }

    if (dbJob) {
      const status = mapDbStatus(dbJob.status);
      const response: JobStatusResponse = {
        jobId: dbJob.id,
        workspaceId: dbJob.workspaceId,
        workspaceSlug: dbJob.workspace.slug,
        threadId: dbJob.threadId,
        status,
        createdAt: dbJob.createdAt.toISOString(),
        ...(liveStatus?.queuePosition !== undefined && status === "queued"
          ? { queuePosition: liveStatus.queuePosition }
          : {}),
        ...(dbJob.startedAt ? { startedAt: dbJob.startedAt.toISOString() } : {}),
        ...(dbJob.finishedAt
          ? { finishedAt: dbJob.finishedAt.toISOString() }
          : {}),
      };

      if (status === "completed") {
        response.result = buildResultFromDbJob(dbJob);
      } else if (status === "failed" || status === "cancelled") {
        response.error =
          dbJob.error ||
          (status === "cancelled"
            ? "Cancelled by user"
            : "Workspace task failed.");
      }

      res.status(200).json(response);
      return;
    }

    res.status(200).json(liveStatus);
  } catch (err: unknown) {
    next(err);
  }
}

export async function streamJob(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { userId, jobId } = requireJobParams(req);

    // Ownership & existence pre-check before switching to SSE headers
    const initialCheck = await prisma.job.findFirst({
      where: { id: jobId, userId },
      select: { id: true },
    });
    if (!initialCheck) {
      const liveCheck = await queueProducer.getJobStatus(jobId, userId);
      if (!liveCheck) {
        throw new NotFoundError(`Job "${jobId}" not found.`);
      }
    }

    // Configure SSE headers
    res.status(200);
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();

    let closed = false;
    let initialized = false;
    const bufferedEvents: JobStreamEventPayload[] = [];
    let unsubscribe: (() => Promise<void>) | null = null;
    let heartbeatTimer: NodeJS.Timeout | null = null;

    const cleanup = () => {
      if (closed) return;
      closed = true;
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
      if (unsubscribe) {
        const fn = unsubscribe;
        unsubscribe = null;
        void fn();
      }
      if (!res.writableEnded) {
        res.end();
      }
    };

    req.on("close", cleanup);

    const deliverEvent = (event: JobStreamEventPayload) => {
      if (closed) return;
      writeSseEvent(res, event);
      if (isTerminalEventType(event.type)) {
        cleanup();
      }
    };

    // 1. SUBSCRIBE FIRST (zero-race anti-missed-event pattern)
    unsubscribe = await subscribeJobEvents(jobId, (event) => {
      if (closed) return;
      if (!initialized) {
        bufferedEvents.push(event);
        return;
      }
      deliverEvent(event);
    });

    if (closed) {
      cleanup();
      return;
    }

    // 2. Immediately check current durable + live state AFTER subscribing
    const [dbJob, liveStatus] = await Promise.all([
      prisma.job.findFirst({
        where: { id: jobId, userId },
        include: { workspace: { select: { slug: true } } },
      }),
      queueProducer.getJobStatus(jobId, userId),
    ]);

    if (closed) {
      cleanup();
      return;
    }

    if (dbJob && isDbTerminal(dbJob.status)) {
      const ts = (dbJob.finishedAt ?? new Date()).toISOString();
      if (dbJob.status === JobStatus.COMPLETED) {
        deliverEvent({
          type: "job_completed",
          jobId: dbJob.id,
          workspaceSlug: dbJob.workspace.slug,
          threadId: dbJob.threadId ?? "",
          result: buildResultFromDbJob(dbJob),
          timestamp: ts,
        });
      } else if (dbJob.status === JobStatus.CANCELLED) {
        deliverEvent({
          type: "job_cancelled",
          jobId: dbJob.id,
          workspaceSlug: dbJob.workspace.slug,
          threadId: dbJob.threadId ?? "",
          reason: dbJob.error || "Cancelled by user",
          timestamp: ts,
        });
      } else {
        deliverEvent({
          type: "job_failed",
          jobId: dbJob.id,
          workspaceSlug: dbJob.workspace.slug,
          threadId: dbJob.threadId ?? "",
          error: dbJob.error || "Workspace task failed.",
          timestamp: ts,
        });
      }
      return;
    }

    // 3. Emit instant snapshot confirmation for live QUEUED / ACTIVE job
    const workspaceSlug =
      dbJob?.workspace.slug ?? liveStatus?.workspaceSlug ?? "";
    const threadId = dbJob?.threadId ?? liveStatus?.threadId ?? "";
    const isActive =
      dbJob?.status === JobStatus.ACTIVE || liveStatus?.status === "active";

    const hasBufferedStart = bufferedEvents.some(
      (e) => e.type === "job_started"
    );
    if (isActive && !hasBufferedStart) {
      writeSseEvent(res, {
        type: "job_started",
        jobId,
        workspaceSlug,
        threadId,
        timestamp: (dbJob?.startedAt ?? new Date()).toISOString(),
      });
    } else if (!isActive) {
      writeSseEvent(res, {
        type: "job_queued",
        jobId,
        workspaceSlug,
        threadId,
        ...(liveStatus?.queuePosition !== undefined
          ? { queuePosition: liveStatus.queuePosition }
          : {}),
        timestamp: (dbJob?.createdAt ?? new Date()).toISOString(),
      });
    }

    // 4. Flush any events buffered during the DB snapshot query
    initialized = true;
    for (const evt of bufferedEvents) {
      if (closed) break;
      deliverEvent(evt);
    }
    bufferedEvents.length = 0;

    if (closed) {
      return;
    }

    // 5. Keepalive heartbeat every 15s
    heartbeatTimer = setInterval(() => {
      if (!closed && !res.writableEnded) {
        res.write(": ping\n\n");
      }
    }, SSE_HEARTBEAT_MS);
  } catch (err: unknown) {
    if (!res.headersSent) {
      next(err);
    } else if (!res.writableEnded) {
      res.end();
    }
  }
}

export async function cancelJob(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { userId, jobId } = requireJobParams(req);

    const dbJob = await prisma.job.findFirst({
      where: { id: jobId, userId },
      include: {
        workspace: {
          select: { slug: true },
        },
      },
    });

    if (!dbJob) {
      throw new NotFoundError(`Job "${jobId}" not found.`);
    }

    if (isDbTerminal(dbJob.status)) {
      throw new ConflictError(
        `Job "${jobId}" is already ${dbJob.status.toLowerCase()} and cannot be cancelled.`
      );
    }

    const cancelResult = await queueProducer.cancelJob({
      jobId,
      userId,
      workspaceSlug: dbJob.workspace.slug,
    });

    if (cancelResult.state === "cancelled") {
      const now = new Date();
      await prisma.job.updateMany({
        where: {
          id: jobId,
          status: { in: [JobStatus.QUEUED, JobStatus.ACTIVE] },
        },
        data: {
          status: JobStatus.CANCELLED,
          error: "Cancelled by user",
          finishedAt: now,
        },
      });

      await publishJobEvent({
        type: "job_cancelled",
        jobId,
        workspaceSlug: dbJob.workspace.slug,
        threadId: dbJob.threadId ?? "",
        reason: "Cancelled by user",
        timestamp: now.toISOString(),
      });

      res.status(200).json({
        jobId,
        status: "cancelled",
      });
      return;
    }

    res.status(202).json({
      jobId,
      status: "cancelling",
    });
  } catch (err: unknown) {
    next(err);
  }
}
