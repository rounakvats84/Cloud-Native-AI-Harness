import { Router } from "express";
import { authRouter } from "./_authRoutes";
import { workspaceRouter } from "./_workspaceRoutes";

export const apiRouter = Router();

apiRouter.use("/auth", authRouter);
apiRouter.use("/workspaces", workspaceRouter);
