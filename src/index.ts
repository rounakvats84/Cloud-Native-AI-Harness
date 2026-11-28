import * as dotenv from "dotenv";
import express, { Request, Response } from "express";

dotenv.config();
import OpenAI from "openai";
import { z } from "zod";
import { runAgentLoop } from "./harness/agent";
import { DockerSandboxProvider } from "./sandbox/dockerSandbox";
import { SandboxProvider } from "./sandbox/types";

const PORT = Number(process.env.PORT ?? 3000);
const MAX_ITERATIONS = Number(process.env.MAX_ITERATIONS ?? 20);
const LLM_MODEL = process.env.LLM_MODEL ?? "gpt-4o-mini";
const SANDBOX_IMAGE = process.env.SANDBOX_IMAGE ?? "alpine:3.20";

if (!process.env.LLM_API_KEY) {
  console.error("Missing LLM_API_KEY in .env");
  process.exit(1);
}

const llmClient = new OpenAI({
  apiKey: process.env.LLM_API_KEY,
  baseURL: process.env.LLM_BASE_URL,
});

// Production swap point: replace DockerSandboxProvider with a cloud/serverless provider later
const sandboxProvider: SandboxProvider = new DockerSandboxProvider(SANDBOX_IMAGE);

const runRequestSchema = z.object({
  prompt: z.string().min(1, "prompt is required"),
  // Optional initial files to seed into /workspace so you can test read + write in a fresh container
  seedFiles: z.record(z.string(), z.string()).optional(),
});

const app = express();
app.use(express.json({ limit: "1mb" }));

app.get("/health", (_req: Request, res: Response) => {
  res.json({ status: "ok", model: LLM_MODEL });
});

app.post("/run", async (req: Request, res: Response) => {
  const parsed = runRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: "Invalid request payload",
      details: parsed.error.issues,
    });
    return;
  }

  const { prompt, seedFiles } = parsed.data;
  const sandbox = await sandboxProvider.create();
  console.log(`[run] Created sandbox ${sandbox.id}`);

  try {
    // Seed initial files into the fresh container if provided
    if (seedFiles) {
      for (const [filePath, content] of Object.entries(seedFiles)) {
        await sandbox.writeFile(filePath, content);
      }
    }

    const result = await runAgentLoop(prompt, sandbox, {
      client: llmClient,
      model: LLM_MODEL,
      maxIterations: MAX_ITERATIONS,
    });

    // Snapshot final files inside /workspace before container is destroyed
    const filePaths = await sandbox.listFiles();
    const finalFiles: Record<string, string> = {};
    for (const filePath of filePaths) {
      finalFiles[filePath] = await sandbox.readFile(filePath);
    }

    res.json({
      sandboxId: sandbox.id,
      ...result,
      finalFiles,
    });
  } catch (err: unknown) {
    console.error(`[run] Error in sandbox ${sandbox.id}:`, err);
    const message = err instanceof Error ? err.message : "Unknown error";
    res.status(500).json({ error: message });
  } finally {
    await sandbox.destroy();
    console.log(`[run] Destroyed sandbox ${sandbox.id}`);
  }
});

async function bootstrap(): Promise<void> {
  await sandboxProvider.init();
  app.listen(PORT, () => {
    console.log(`[server] Agent Harness V0 listening on http://localhost:${PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error("[server] Failed to start:", err);
  process.exit(1);
});