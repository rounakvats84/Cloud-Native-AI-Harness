import { executeWorkspaceJob } from "./brain";
import { env } from "./config";
import { closeDatabase, initDatabase } from "./db";
import { closeEventBus, initEventBus } from "./events";
import {
  closeWorkspaceLock,
  createWorkerConsumer,
  initWorkspaceLock,
} from "./queue";
import { sandboxProvider } from "./sandbox";
import { startHealthServer } from "./server";
import { storageProvider } from "./storage";

async function bootstrap(): Promise<void> {
  await initDatabase();
  console.log("[worker] Neon Postgres (Prisma) ready.");

  await initEventBus();
  console.log(`[worker] Redis event bus ready (${env.REDIS_URL}).`);

  await sandboxProvider.init();
  console.log("[worker] Sandbox provider ready.");

  await storageProvider.init();
  console.log("[worker] Cloudflare R2 storage ready.");

  await initWorkspaceLock();
  console.log(`[worker] Redis workspace lock ready (${env.REDIS_URL}).`);

  const consumer = createWorkerConsumer(executeWorkspaceJob);
  await consumer.start();
  console.log(
    `[worker] Consuming queue "${env.QUEUE_NAME}" (concurrency=${env.WORKER_CONCURRENCY}, model=${env.LLM_MODEL}).`
  );

  const healthServer = await startHealthServer(() => consumer.getStats());

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.log(
      `[worker] Received ${signal}. Draining active jobs and shutting down...`
    );

    await new Promise<void>((resolve) => healthServer.close(() => resolve()));
    await consumer.stop();
    await closeWorkspaceLock();
    await closeEventBus();
    await closeDatabase();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

bootstrap().catch((err) => {
  console.error("[worker] Failed to start:", err);
  process.exit(1);
});
