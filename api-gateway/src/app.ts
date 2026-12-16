import cors from "cors";
import express, { type Express, type Request, type Response } from "express";
import { env } from "./config/env";
import { checkDatabaseHealth } from "./db/prisma";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler";
import { apiRouter } from "./routes";

function parseAllowedOrigins(raw: string): string[] {
  return raw
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
}

export function createApp(): Express {
  const app = express();
  const allowedOrigins = parseAllowedOrigins(env.CORS_ORIGIN);

  app.use(
    cors({
      origin: (origin, callback) => {
        // Allow non-browser clients (Postman, curl, server-to-server) with no Origin header
        if (!origin) {
          callback(null, true);
          return;
        }
        if (allowedOrigins.includes("*") || allowedOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Authorization", "Content-Type"],
      exposedHeaders: [
        "Content-Disposition",
        "X-RateLimit-Limit",
        "X-RateLimit-Remaining",
        "X-RateLimit-Reset",
        "Retry-After",
      ],
      credentials: true,
    })
  );

  app.use(express.json({ limit: "1mb" }));

  app.get("/health", async (_req: Request, res: Response) => {
    const dbHealthy = await checkDatabaseHealth();
    res.status(dbHealthy ? 200 : 503).json({
      status: dbHealthy ? "ok" : "degraded",
      service: "api-gateway",
      queue: env.QUEUE_NAME,
      db: dbHealthy ? "ok" : "error",
    });
  });

  app.use("/api", apiRouter);
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
