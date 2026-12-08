import { Router } from "express";
import { authRouter } from "./authRoutes";
import { jobRouter } from "./jobRoutes";
import { workspaceRouter } from "./workspaceRoutes";

export const apiRouter = Router();

apiRouter.use("/auth", authRouter);
apiRouter.use("/workspaces", workspaceRouter);
apiRouter.use("/jobs", jobRouter);
