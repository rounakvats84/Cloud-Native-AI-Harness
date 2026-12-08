import type { NextFunction, Request, Response } from "express";
import {
  BadRequestError,
  NotFoundError,
  UnauthorizedError,
} from "../middleware/errorHandler";
import { queueProducer } from "../queue/bullmqProducer";

export async function getJob(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.auth?.userId;
    if (!userId) {
      throw new UnauthorizedError();
    }

    const rawJobId = req.params.jobId;
    const jobId = typeof rawJobId === "string" ? rawJobId.trim() : "";
    if (!jobId) {
      throw new BadRequestError("jobId is required.");
    }

    const status = await queueProducer.getJobStatus(jobId, userId);
    if (!status) {
      throw new NotFoundError(`Job "${jobId}" not found.`);
    }

    res.status(200).json(status);
  } catch (err: unknown) {
    next(err);
  }
}
