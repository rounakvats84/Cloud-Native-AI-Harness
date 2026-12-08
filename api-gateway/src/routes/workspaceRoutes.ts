import { Router } from "express";
import { z } from "zod";
import {
  deleteWorkspace,
  getWorkspaceFiles,
  runWorkspace,
} from "../controllers/workspaceController";
import { authMiddleware } from "../middleware/authMiddleware";
import { validateRequest } from "../middleware/validateRequest";

const runBodySchema = z.object({
  prompt: z.string().min(1, "prompt is required"),
});

export const workspaceRouter = Router();
workspaceRouter.use(authMiddleware);

workspaceRouter.post(
  "/:workspaceId/run",
  validateRequest({ body: runBodySchema }),
  runWorkspace
);
workspaceRouter.get("/:workspaceId/files", getWorkspaceFiles);
workspaceRouter.delete("/:workspaceId", deleteWorkspace);
