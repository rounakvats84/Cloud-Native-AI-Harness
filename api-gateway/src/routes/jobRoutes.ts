import { Router } from "express";
import { getJob } from "../controllers/jobController";
import { authMiddleware } from "../middleware/authMiddleware";

export const jobRouter = Router();
jobRouter.use(authMiddleware);

jobRouter.get("/:jobId", getJob);
