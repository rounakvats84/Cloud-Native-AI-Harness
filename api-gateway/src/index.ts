import { createApp } from "./app";
import { env } from "./config/env";
import { closeDatabase, initDatabase } from "./db/prisma";
import {
  closeJobStreamSubscriber,
  initJobStreamSubscriber,
} from "./events/jobStreamSubscriber";
import { closeRateLimiter, initRateLimiter } from "./middleware/rateLimiter";
import { queueProducer } from "./queue/bullmqProducer";
import { r2Storage } from "./storage/r2Storage";

async function bootstrap(): Promise<void> {
  await initDatabase();
  console.log("[api-gateway] Neon Postgres (Prisma) ready.");

  await queueProducer.init();
  console.log(
    `[api-gateway] Redis queue "${env.QUEUE_NAME}" ready (${env.REDIS_URL}).`
  );

  await initJobStreamSubscriber();
  await initRateLimiter();
  console.log("[api-gateway] Redis SSE Pub/Sub & rate limiter ready.");

  await r2Storage.init();
  console.log("[api-gateway] Cloudflare R2 storage ready.");

  const app = createApp();
  const server = app.listen(env.PORT, () => {
    console.log(`[api-gateway] Listening on http://localhost:${env.PORT}`);
  });

  const shutdown = async (signal: string): Promise<void> => {
    console.log(`[api-gateway] Received ${signal}. Shutting down gracefully...`);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeJobStreamSubscriber();
    await closeRateLimiter();
    await queueProducer.close();
    await closeDatabase();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

bootstrap().catch((err) => {
  console.error("[api-gateway] Failed to start:", err);
  process.exit(1);
});
