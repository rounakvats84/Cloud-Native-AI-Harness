import { Router } from "express";
import { cancelJob, getJob, streamJob } from "../controllers/jobController";
import { authMiddleware } from "../middleware/authMiddleware";

export const jobRouter = Router();
jobRouter.use(authMiddleware);

jobRouter.get("/:jobId", getJob);
jobRouter.get("/:jobId/stream", streamJob);
jobRouter.post("/:jobId/cancel", cancelJob);
