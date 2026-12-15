import type { NextFunction, Request, Response } from "express";
import { Prisma, prisma } from "../db/prisma";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  UnauthorizedError,
} from "../middleware/errorHandler";
import { queueProducer } from "../queue/bullmqProducer";
import {
  InvalidWorkspaceIdError,
  r2Storage,
  validateWorkspaceId,
} from "../storage/r2Storage";
import { enqueueThreadRun } from "./threadController";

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

function requireUserId(req: Request): string {
  const userId = req.auth?.userId;
  if (!userId) {
    throw new UnauthorizedError();
  }
  return userId;
}

export async function createWorkspace(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = requireUserId(req);
    const { slug: rawSlug, name } = req.body as {
      slug: string;
      name?: string;
    };

    let slug: string;
    try {
      slug = validateWorkspaceId(rawSlug);
    } catch (err: unknown) {
      if (err instanceof InvalidWorkspaceIdError) {
        throw new BadRequestError(err.message);
      }
      throw err;
    }

    try {
      const workspace = await prisma.workspace.create({
        data: {
          userId,
          slug,
          name: name?.trim() || slug,
        },
        include: {
          _count: {
            select: { threads: true, jobs: true },
          },
        },
      });

      res.status(201).json(workspace);
    } catch (err: unknown) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2002"
      ) {
        throw new ConflictError(
          `Workspace with slug "${slug}" already exists.`
        );
      }
      throw err;
    }
  } catch (err: unknown) {
    next(err);
  }
}

export async function listWorkspaces(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = requireUserId(req);

    const workspaces = await prisma.workspace.findMany({
      where: { userId },
      orderBy: { updatedAt: "desc" },
      include: {
        _count: {
          select: { threads: true, jobs: true },
        },
      },
    });

    res.status(200).json({ workspaces });
  } catch (err: unknown) {
    next(err);
  }
}

export async function getWorkspace(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = requireUserId(req);
    const workspaceSlug = extractWorkspaceSlug(req);

    const workspace = await prisma.workspace.findUnique({
      where: { userId_slug: { userId, slug: workspaceSlug } },
      include: {
        _count: {
          select: { threads: true, jobs: true },
        },
      },
    });

    if (!workspace) {
      throw new NotFoundError(`Workspace "${workspaceSlug}" does not exist.`);
    }

    res.status(200).json(workspace);
  } catch (err: unknown) {
    next(err);
  }
}

export async function runWorkspace(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = requireUserId(req);
    const workspaceSlug = extractWorkspaceSlug(req);
    const { prompt, threadId: requestedThreadId } = req.body as {
      prompt: string;
      threadId?: string;
    };

    // Backward-compatible shorthand: auto-upsert workspace by (userId, slug)
    const workspace = await prisma.workspace.upsert({
      where: { userId_slug: { userId, slug: workspaceSlug } },
      create: {
        userId,
        slug: workspaceSlug,
        name: workspaceSlug,
      },
      update: {},
    });

    let threadId: string;
    if (requestedThreadId) {
      const existingThread = await prisma.thread.findFirst({
        where: {
          id: requestedThreadId,
          workspaceId: workspace.id,
          userId,
        },
      });
      if (!existingThread) {
        throw new NotFoundError(`Thread "${requestedThreadId}" not found.`);
      }
      threadId = existingThread.id;
    } else {
      const newThread = await prisma.thread.create({
        data: {
          workspaceId: workspace.id,
          userId,
          title: "New Chat",
        },
      });
      threadId = newThread.id;
    }

    const accepted = await enqueueThreadRun({
      userId,
      workspace: { id: workspace.id, slug: workspace.slug },
      threadId,
      prompt,
    });

    res.status(202).json(accepted);
  } catch (err: unknown) {
    next(err);
  }
}

export async function getWorkspaceFiles(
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

    const files = await r2Storage.getWorkspaceFiles(userId, workspaceSlug);

    res.status(200).json({
      workspaceId: workspace.id,
      workspaceSlug: workspace.slug,
      files: files ?? {},
    });
  } catch (err: unknown) {
    next(err);
  }
}

export async function downloadWorkspace(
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

    const snapshot = await r2Storage.getSnapshot(userId, workspaceSlug);
    if (!snapshot) {
      throw new NotFoundError(
        `Workspace "${workspaceSlug}" has no files to download yet.`
      );
    }

    res.status(200);
    res.setHeader("Content-Type", "application/gzip");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${workspace.slug}.tar.gz"`
    );
    res.setHeader("Content-Length", String(snapshot.length));
    res.send(snapshot);
  } catch (err: unknown) {
    next(err);
  }
}

export async function listWorkspaceJobs(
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

    const rawLimit =
      typeof req.query.limit === "string" ? Number(req.query.limit) : 50;
    const limit =
      Number.isInteger(rawLimit) && rawLimit >= 1
        ? Math.min(rawLimit, 100)
        : 50;

    const jobs = await prisma.job.findMany({
      where: { workspaceId: workspace.id, userId },
      orderBy: { createdAt: "desc" },
      take: limit,
      select: {
        id: true,
        workspaceId: true,
        threadId: true,
        prompt: true,
        status: true,
        sandboxId: true,
        hydratedFromStorage: true,
        answer: true,
        iterations: true,
        stoppedReason: true,
        trace: true,
        files: true,
        promptTokens: true,
        completionTokens: true,
        error: true,
        createdAt: true,
        startedAt: true,
        finishedAt: true,
      },
    });

    res.status(200).json({
      workspaceId: workspace.id,
      workspaceSlug: workspace.slug,
      jobs,
    });
  } catch (err: unknown) {
    next(err);
  }
}

export async function deleteWorkspace(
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

    const busy = await queueProducer.isWorkspaceBusy(userId, workspaceSlug);
    if (busy) {
      throw new ConflictError(
        `Workspace "${workspaceSlug}" currently has an active or queued job. Wait for it to finish before deleting.`
      );
    }

    await r2Storage.deleteSnapshot(userId, workspaceSlug);

    // Cascades Thread, Message, and Job rows in Neon Postgres
    await prisma.workspace.delete({
      where: { id: workspace.id },
    });

    res.status(200).json({
      deleted: true,
      workspaceSlug: workspace.slug,
    });
  } catch (err: unknown) {
    next(err);
  }
}
