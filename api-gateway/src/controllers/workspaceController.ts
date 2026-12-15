import type { NextFunction, Request, Response } from "express";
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

function extractWorkspaceId(req: Request): string {
  const raw = req.params.workspaceId;
  const workspaceId = typeof raw === "string" ? raw : "";
  try {
    return validateWorkspaceId(workspaceId);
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

export async function runWorkspace(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = requireUserId(req);
    const workspaceId = extractWorkspaceId(req);
    const { prompt } = req.body as { prompt: string };

    const { jobId, queuePosition } = await queueProducer.enqueueWorkspaceTask({
      userId,
      workspaceId,
      prompt,
      enqueuedAt: new Date().toISOString(),
    });

    res.status(202).json({
      jobId,
      status: "queued",
      workspaceId,
      queuePosition,
      statusUrl: `/api/jobs/${jobId}`,
    });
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
    const workspaceId = extractWorkspaceId(req);

    const files = await r2Storage.getWorkspaceFiles(userId, workspaceId);
    if (files === null) {
      throw new NotFoundError(`Workspace "${workspaceId}" does not exist.`);
    }

    res.status(200).json({
      workspaceId,
      files,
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
    const workspaceId = extractWorkspaceId(req);

    const busy = await queueProducer.isWorkspaceBusy(userId, workspaceId);
    if (busy) {
      throw new ConflictError(
        `Workspace "${workspaceId}" currently has an active or queued job. Wait for it to finish before deleting.`
      );
    }

    await r2Storage.deleteSnapshot(userId, workspaceId);

    res.status(200).json({
      deleted: true,
      workspaceId,
    });
  } catch (err: unknown) {
    next(err);
  }
}
