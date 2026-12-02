import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { authMiddleware } from "../auth";
import {
  deleteWorkspace,
  getWorkspaceFiles,
  runWorkspaceTask,
  WorkspaceNotFoundError,
  WorkspaceValidationError,
} from "../brain";

const runRequestSchema = z.object({
  prompt: z.string().min(1, "prompt is required"),
});

function getWorkspaceIdParam(req: Request): string {
  const raw = req.params.workspaceId;
  return typeof raw === "string" ? raw : "";
}

function handleWorkspaceError(res: Response, err: unknown, context: string): void {
  if (err instanceof WorkspaceValidationError) {
    res.status(400).json({ error: err.message });
    return;
  }
  if (err instanceof WorkspaceNotFoundError) {
    res.status(404).json({ error: err.message });
    return;
  }
  console.error(`[workspace:${context}] Error:`, err);
  const message = err instanceof Error ? err.message : "Unknown error";
  res.status(500).json({ error: message });
}

export const workspaceRouter = Router();
workspaceRouter.use(authMiddleware);

workspaceRouter.post("/:workspaceId/run", async (req: Request, res: Response) => {
  const userId = req.auth?.userId;
  if (!userId) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  const parsed = runRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: "Invalid request payload",
      details: parsed.error.issues,
    });
    return;
  }

  const workspaceId = getWorkspaceIdParam(req);

  try {
    const result = await runWorkspaceTask(userId, workspaceId, parsed.data.prompt);
    res.status(200).json(result);
  } catch (err: unknown) {
    handleWorkspaceError(res, err, "run");
  }
});

workspaceRouter.get("/:workspaceId/files", async (req: Request, res: Response) => {
  const userId = req.auth?.userId;
  if (!userId) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  const workspaceId = getWorkspaceIdParam(req);

  try {
    const result = await getWorkspaceFiles(userId, workspaceId);
    res.status(200).json(result);
  } catch (err: unknown) {
    handleWorkspaceError(res, err, "files");
  }
});

workspaceRouter.delete("/:workspaceId", async (req: Request, res: Response) => {
  const userId = req.auth?.userId;
  if (!userId) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  const workspaceId = getWorkspaceIdParam(req);

  try {
    const result = await deleteWorkspace(userId, workspaceId);
    res.status(200).json(result);
  } catch (err: unknown) {
    handleWorkspaceError(res, err, "delete");
  }
});
