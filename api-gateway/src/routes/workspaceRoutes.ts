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
  downloadWorkspace,
  getWorkspace,
  getWorkspaceFiles,
  listWorkspaceJobs,
  listWorkspaces,
  runWorkspace,
} from "../controllers/workspaceController";
import { authMiddleware } from "../middleware/authMiddleware";
import { runRateLimiter } from "../middleware/rateLimiter";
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

// Workspace CRUD, metadata, R2 inspection & archive download
workspaceRouter.post(
  "/",
  validateRequest({ body: createWorkspaceBodySchema }),
  createWorkspace
);
workspaceRouter.get("/", listWorkspaces);
workspaceRouter.get("/:workspaceSlug", getWorkspace);
workspaceRouter.get("/:workspaceSlug/files", getWorkspaceFiles);
workspaceRouter.get("/:workspaceSlug/download", downloadWorkspace);
workspaceRouter.get("/:workspaceSlug/jobs", listWorkspaceJobs);
workspaceRouter.delete("/:workspaceSlug", deleteWorkspace);

// Backward-compatible shorthand run endpoint (rate-limited)
workspaceRouter.post(
  "/:workspaceSlug/run",
  runRateLimiter,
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
  runRateLimiter,
  validateRequest({ body: runThreadBodySchema }),
  runThread
);
