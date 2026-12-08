import express, { type Request, type Response } from "express";
import type { Server } from "http";
import { env } from "./config";
import type { WorkerStats } from "./queue";

export function startHealthServer(getStats: () => WorkerStats): Promise<Server> {
  const app = express();

  app.get("/health", (_req: Request, res: Response) => {
    res.status(200).json({
      status: "ok",
      service: "worker",
      queue: env.QUEUE_NAME,
      concurrency: env.WORKER_CONCURRENCY,
      model: env.LLM_MODEL,
      stats: getStats(),
    });
  });

  return new Promise<Server>((resolve) => {
    const server = app.listen(env.WORKER_PORT, () => {
      console.log(
        `[worker] Health server listening on http://localhost:${env.WORKER_PORT}/health`
      );
      resolve(server);
    });
  });
}
