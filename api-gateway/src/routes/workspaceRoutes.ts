import { Router } from "express";
import { z } from "zod";
import {
  createThread,
  deleteThread,
  getThreadMessages,
  listThreads,
  runThread,
} from "../controllers/threadController";
import {
  createWorkspace,
  deleteWorkspace,
  getWorkspace,
  getWorkspaceFiles,
  listWorkspaceJobs,
  listWorkspaces,
  runWorkspace,
} from "../controllers/workspaceController";
import { authMiddleware } from "../middleware/authMiddleware";
import { validateRequest } from "../middleware/validateRequest";
import { WORKSPACE_ID_REGEX } from "../storage/r2Storage";

const createWorkspaceBodySchema = z.object({
  slug: z
    .string()
    .regex(
      WORKSPACE_ID_REGEX,
      `slug must match ${WORKSPACE_ID_REGEX.source}`
    ),
  name: z.string().min(1).max(120).optional(),
});

const createThreadBodySchema = z
  .object({
    title: z.string().min(1).max(200).optional(),
  })
  .optional()
  .default({});

const runShorthandBodySchema = z.object({
  prompt: z.string().min(1, "prompt is required"),
  threadId: z.string().uuid("threadId must be a valid UUID").optional(),
});

const runThreadBodySchema = z.object({
  prompt: z.string().min(1, "prompt is required"),
});

export const workspaceRouter = Router();
workspaceRouter.use(authMiddleware);

// Workspace CRUD & metadata
workspaceRouter.post(
  "/",
  validateRequest({ body: createWorkspaceBodySchema }),
  createWorkspace
);
workspaceRouter.get("/", listWorkspaces);
workspaceRouter.get("/:workspaceSlug", getWorkspace);
workspaceRouter.get("/:workspaceSlug/files", getWorkspaceFiles);
workspaceRouter.get("/:workspaceSlug/jobs", listWorkspaceJobs);
workspaceRouter.delete("/:workspaceSlug", deleteWorkspace);

// Backward-compatible shorthand run endpoint
workspaceRouter.post(
  "/:workspaceSlug/run",
  validateRequest({ body: runShorthandBodySchema }),
  runWorkspace
);

// 1:N Nested Thread (Chat) routes
workspaceRouter.post(
  "/:workspaceSlug/threads",
  validateRequest({ body: createThreadBodySchema }),
  createThread
);
workspaceRouter.get("/:workspaceSlug/threads", listThreads);
workspaceRouter.get(
  "/:workspaceSlug/threads/:threadId/messages",
  getThreadMessages
);
workspaceRouter.delete("/:workspaceSlug/threads/:threadId", deleteThread);
workspaceRouter.post(
  "/:workspaceSlug/threads/:threadId/run",
  validateRequest({ body: runThreadBodySchema }),
  runThread
);
