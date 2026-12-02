import express, {
  type NextFunction,
  type Request,
  type Response,
} from "express";
import { env } from "./config";
import { apiRouter } from "./controller";
import { sandboxProvider } from "./sandbox";
import { storageProvider } from "./storage";

const app = express();
app.use(express.json({ limit: "1mb" }));

app.get("/health", (_req: Request, res: Response) => {
  res.json({ status: "ok", model: env.LLM_MODEL });
});

app.use("/api", apiRouter);

app.use(
  (err: unknown, _req: Request, res: Response, _next: NextFunction): void => {
    if (
      err instanceof SyntaxError &&
      typeof (err as { status?: number }).status === "number" &&
      (err as { status?: number }).status === 400
    ) {
      res.status(400).json({ error: "Malformed JSON request body." });
      return;
    }

    console.error("[server] Unhandled error:", err);
    res.status(500).json({ error: "Internal server error." });
  }
);

async function bootstrap(): Promise<void> {
  await sandboxProvider.init();
  console.log("[server] Sandbox provider ready.");

  await storageProvider.init();
  console.log("[server] Cloudflare R2 storage ready.");

  app.listen(env.PORT, () => {
    console.log(
      `[server] Agent Harness V1 listening on http://localhost:${env.PORT}`
    );
  });
}

bootstrap().catch((err) => {
  console.error("[server] Failed to start:", err);
  process.exit(1);
});
