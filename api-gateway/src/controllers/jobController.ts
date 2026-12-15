import type { NextFunction, Request, Response } from "express";
import { JobStatus, prisma } from "../db/prisma";
import {
  BadRequestError,
  NotFoundError,
  UnauthorizedError,
} from "../middleware/errorHandler";
import { queueProducer } from "../queue/bullmqProducer";
import type {
  JobState,
  JobStatusResponse,
  ToolTraceEntry,
} from "../queue/queueInterface";

function mapDbStatus(status: JobStatus): JobState {
  switch (status) {
    case JobStatus.ACTIVE:
      return "active";
    case JobStatus.COMPLETED:
      return "completed";
    case JobStatus.FAILED:
      return "failed";
    default:
      return "queued";
  }
}

export async function getJob(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.auth?.userId;
    if (!userId) {
      throw new UnauthorizedError();
    }

    const rawJobId = req.params.jobId;
    const jobId = typeof rawJobId === "string" ? rawJobId.trim() : "";
    if (!jobId) {
      throw new BadRequestError("jobId is required.");
    }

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

    // If Redis has live queued/active state and DB isn't terminal yet, prefer Redis
    if (
      liveStatus &&
      (liveStatus.status === "queued" || liveStatus.status === "active") &&
      (!dbJob ||
        (dbJob.status !== JobStatus.COMPLETED &&
          dbJob.status !== JobStatus.FAILED))
    ) {
      res.status(200).json({
        ...liveStatus,
        workspaceSlug: liveStatus.workspaceSlug ?? dbJob?.workspace.slug,
        threadId: liveStatus.threadId ?? dbJob?.threadId,
      });
      return;
    }

    // If durable DB record exists, build full response from Neon (resilient to Redis trim/restart)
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
        response.result = {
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
      } else if (status === "failed") {
        response.error = dbJob.error || "Workspace task failed.";
      }

      res.status(200).json(response);
      return;
    }

    res.status(200).json(liveStatus);
  } catch (err: unknown) {
    next(err);
  }
}
