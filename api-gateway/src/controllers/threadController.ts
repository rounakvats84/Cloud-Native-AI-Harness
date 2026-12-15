import type { NextFunction, Request, Response } from "express";
import { JobStatus, prisma } from "../db/prisma";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  UnauthorizedError,
} from "../middleware/errorHandler";
import { queueProducer } from "../queue/bullmqProducer";
import { generateJobId } from "../queue/queueInterface";
import {
  InvalidWorkspaceIdError,
  validateWorkspaceId,
} from "../storage/r2Storage";

function requireUserId(req: Request): string {
  const userId = req.auth?.userId;
  if (!userId) {
    throw new UnauthorizedError();
  }
  return userId;
}

function extractWorkspaceSlug(req: Request): string {
  const raw = req.params.workspaceSlug;
  const slug = typeof raw === "string" ? raw : "";
  try {
    return validateWorkspaceId(slug);
  } catch (err: unknown) {
    if (err instanceof InvalidWorkspaceIdError) {
      throw new BadRequestError(err.message);
    }
    throw err;
  }
}

function extractThreadId(req: Request): string {
  const raw = req.params.threadId;
  const threadId = typeof raw === "string" ? raw.trim() : "";
  if (!threadId) {
    throw new BadRequestError("threadId is required.");
  }
  return threadId;
}

export async function enqueueThreadRun(params: {
  userId: string;
  workspace: { id: string; slug: string };
  threadId: string;
  prompt: string;
}) {
  const { userId, workspace, threadId, prompt } = params;
  const jobId = generateJobId();
  const enqueuedAt = new Date().toISOString();

  // Persist QUEUED job row in Neon BEFORE pushing to Redis so worker always finds it
  await prisma.job.create({
    data: {
      id: jobId,
      workspaceId: workspace.id,
      threadId,
      userId,
      prompt,
      status: JobStatus.QUEUED,
    },
  });

  try {
    const { queuePosition } = await queueProducer.enqueueWorkspaceTask({
      jobId,
      userId,
      workspaceId: workspace.id,
      workspaceSlug: workspace.slug,
      threadId,
      prompt,
      enqueuedAt,
    });

    return {
      jobId,
      workspaceId: workspace.id,
      workspaceSlug: workspace.slug,
      threadId,
      status: "queued" as const,
      queuePosition,
      statusUrl: `/api/jobs/${jobId}`,
    };
  } catch (err: unknown) {
    const errorMessage =
      err instanceof Error ? err.message : "Failed to enqueue job to Redis.";
    await prisma.job
      .update({
        where: { id: jobId },
        data: {
          status: JobStatus.FAILED,
          error: errorMessage,
          finishedAt: new Date(),
        },
      })
      .catch((dbErr: unknown) => {
        console.error(
          `[api-gateway:thread] Failed to mark job=${jobId} FAILED after Redis error:`,
          dbErr
        );
      });
    throw err;
  }
}

export async function createThread(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = requireUserId(req);
    const workspaceSlug = extractWorkspaceSlug(req);
    const body = (req.body ?? {}) as { title?: string };
    const title = body.title?.trim() || "New Chat";

    const workspace = await prisma.workspace.findUnique({
      where: { userId_slug: { userId, slug: workspaceSlug } },
    });

    if (!workspace) {
      throw new NotFoundError(`Workspace "${workspaceSlug}" does not exist.`);
    }

    const thread = await prisma.thread.create({
      data: {
        workspaceId: workspace.id,
        userId,
        title,
      },
      include: {
        _count: {
          select: { messages: true, jobs: true },
        },
      },
    });

    res.status(201).json(thread);
  } catch (err: unknown) {
    next(err);
  }
}

export async function listThreads(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = requireUserId(req);
    const workspaceSlug = extractWorkspaceSlug(req);

    const workspace = await prisma.workspace.findUnique({
      where: { userId_slug: { userId, slug: workspaceSlug } },
    });

    if (!workspace) {
      throw new NotFoundError(`Workspace "${workspaceSlug}" does not exist.`);
    }

    const threads = await prisma.thread.findMany({
      where: { workspaceId: workspace.id, userId },
      orderBy: { updatedAt: "desc" },
      include: {
        _count: {
          select: { messages: true, jobs: true },
        },
      },
    });

    res.status(200).json({
      workspaceId: workspace.id,
      workspaceSlug: workspace.slug,
      threads,
    });
  } catch (err: unknown) {
    next(err);
  }
}

export async function getThreadMessages(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = requireUserId(req);
    const workspaceSlug = extractWorkspaceSlug(req);
    const threadId = extractThreadId(req);

    const workspace = await prisma.workspace.findUnique({
      where: { userId_slug: { userId, slug: workspaceSlug } },
    });

    if (!workspace) {
      throw new NotFoundError(`Workspace "${workspaceSlug}" does not exist.`);
    }

    const thread = await prisma.thread.findFirst({
      where: {
        id: threadId,
        workspaceId: workspace.id,
        userId,
      },
    });

    if (!thread) {
      throw new NotFoundError(`Thread "${threadId}" not found.`);
    }

    const messages = await prisma.message.findMany({
      where: { threadId: thread.id },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        role: true,
        content: true,
        jobId: true,
        createdAt: true,
        job: {
          select: {
            id: true,
            status: true,
            iterations: true,
            stoppedReason: true,
            trace: true,
            files: true,
            promptTokens: true,
            completionTokens: true,
            error: true,
            startedAt: true,
            finishedAt: true,
          },
        },
      },
    });

    res.status(200).json({
      workspaceId: workspace.id,
      workspaceSlug: workspace.slug,
      threadId: thread.id,
      title: thread.title,
      messages,
    });
  } catch (err: unknown) {
    next(err);
  }
}

export async function deleteThread(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = requireUserId(req);
    const workspaceSlug = extractWorkspaceSlug(req);
    const threadId = extractThreadId(req);

    const workspace = await prisma.workspace.findUnique({
      where: { userId_slug: { userId, slug: workspaceSlug } },
    });

    if (!workspace) {
      throw new NotFoundError(`Workspace "${workspaceSlug}" does not exist.`);
    }

    const thread = await prisma.thread.findFirst({
      where: {
        id: threadId,
        workspaceId: workspace.id,
        userId,
      },
    });

    if (!thread) {
      throw new NotFoundError(`Thread "${threadId}" not found.`);
    }

    const activeJob = await prisma.job.findFirst({
      where: {
        threadId: thread.id,
        status: { in: [JobStatus.QUEUED, JobStatus.ACTIVE] },
      },
      select: { id: true },
    });

    if (activeJob) {
      throw new ConflictError(
        `Thread "${threadId}" currently has an active or queued job. Wait for it to finish before deleting.`
      );
    }

    // Cascades only Message rows; sets Job.threadId = null; never touches Workspace or R2 snapshot
    await prisma.thread.delete({
      where: { id: thread.id },
    });

    res.status(200).json({
      deleted: true,
      threadId: thread.id,
    });
  } catch (err: unknown) {
    next(err);
  }
}

export async function runThread(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = requireUserId(req);
    const workspaceSlug = extractWorkspaceSlug(req);
    const threadId = extractThreadId(req);
    const { prompt } = req.body as { prompt: string };

    const workspace = await prisma.workspace.findUnique({
      where: { userId_slug: { userId, slug: workspaceSlug } },
    });

    if (!workspace) {
      throw new NotFoundError(`Workspace "${workspaceSlug}" does not exist.`);
    }

    const thread = await prisma.thread.findFirst({
      where: {
        id: threadId,
        workspaceId: workspace.id,
        userId,
      },
    });

    if (!thread) {
      throw new NotFoundError(`Thread "${threadId}" not found.`);
    }

    const accepted = await enqueueThreadRun({
      userId,
      workspace: { id: workspace.id, slug: workspace.slug },
      threadId: thread.id,
      prompt,
    });

    res.status(202).json(accepted);
  } catch (err: unknown) {
    next(err);
  }
}
