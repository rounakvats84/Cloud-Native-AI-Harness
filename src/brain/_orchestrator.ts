import { Readable } from "stream";
import tar from "tar-stream";
import { createGunzip } from "zlib";
import { env } from "../config";
import {
  createLlmClient,
  runAgentLoop,
  type AgentRunResult,
} from "../harness";
import { sandboxProvider } from "../sandbox";
import {
  InvalidWorkspaceIdError,
  storageProvider,
  validateWorkspaceId,
} from "../storage";

const MAX_INSPECT_FILE_BYTES = 512 * 1024; // 512 KB per file
const MAX_INSPECT_TOTAL_BYTES = 10 * 1024 * 1024; // 10 MB total response cap

const llmClient = createLlmClient();

export class WorkspaceValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkspaceValidationError";
  }
}

export class WorkspaceNotFoundError extends Error {
  constructor(workspaceId: string) {
    super(`Workspace "${workspaceId}" does not exist.`);
    this.name = "WorkspaceNotFoundError";
  }
}

export interface RunWorkspaceTaskResult extends AgentRunResult {
  workspaceId: string;
  sandboxId: string;
  hydratedFromStorage: boolean;
  files: string[];
}

export interface WorkspaceFilesResult {
  workspaceId: string;
  files: Record<string, string>;
}

export interface DeleteWorkspaceResult {
  deleted: true;
  workspaceId: string;
}

function assertValidWorkspaceId(workspaceId: string): string {
  try {
    return validateWorkspaceId(workspaceId);
  } catch (err: unknown) {
    if (err instanceof InvalidWorkspaceIdError) {
      throw new WorkspaceValidationError(err.message);
    }
    throw err;
  }
}

function normalizeArchivePath(entryName: string): string | null {
  const cleaned = entryName.replace(/^\.\/+/, "").replace(/^\/+/, "");
  if (!cleaned || cleaned === "." || cleaned.includes("..")) {
    return null;
  }
  return cleaned;
}

async function extractFilesFromTarGz(
  tarGzBuffer: Buffer
): Promise<Record<string, string>> {
  return new Promise<Record<string, string>>((resolve, reject) => {
    const files: Record<string, string> = {};
    let totalBytes = 0;

    const extract = tar.extract();
    const gunzip = createGunzip();
    const source = Readable.from(tarGzBuffer);

    extract.on("entry", (header, stream, next) => {
      if (header.type !== "file") {
        stream.resume();
        next();
        return;
      }

      const normalizedPath = normalizeArchivePath(header.name);
      if (!normalizedPath) {
        stream.resume();
        next();
        return;
      }

      const chunks: Buffer[] = [];
      let fileBytes = 0;
      let exceeded = false;

      stream.on("data", (chunk: unknown) => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
        fileBytes += buf.length;
        totalBytes += buf.length;
        if (
          fileBytes <= MAX_INSPECT_FILE_BYTES &&
          totalBytes <= MAX_INSPECT_TOTAL_BYTES
        ) {
          chunks.push(buf);
        } else {
          exceeded = true;
        }
      });

      stream.on("end", () => {
        files[normalizedPath] = exceeded
          ? `[File truncated: exceeded inspection size limit]`
          : Buffer.concat(chunks).toString("utf8");
        next();
      });

      stream.on("error", (err) => {
        next(err);
      });
    });

    extract.on("finish", () => resolve(files));
    extract.on("error", reject);
    gunzip.on("error", reject);
    source.on("error", reject);

    source.pipe(gunzip).pipe(extract);
  });
}

export async function runWorkspaceTask(
  userId: string,
  workspaceId: string,
  prompt: string
): Promise<RunWorkspaceTaskResult> {
  const validWorkspaceId = assertValidWorkspaceId(workspaceId);
  const sandbox = await sandboxProvider.create();
  console.log(
    `[brain] Created sandbox ${sandbox.id} for user=${userId} workspace=${validWorkspaceId}`
  );

  try {
    const snapshot = await storageProvider.getSnapshot(userId, validWorkspaceId);
    const hydratedFromStorage = snapshot !== null;

    if (snapshot !== null) {
      await sandbox.importArchive(snapshot);
    }

    const result = await runAgentLoop(prompt, sandbox, {
      client: llmClient,
      model: env.LLM_MODEL,
      maxIterations: env.MAX_ITERATIONS,
    });

    const updatedArchive = await sandbox.exportArchive();
    await storageProvider.putSnapshot(userId, validWorkspaceId, updatedArchive);

    const files = await sandbox.listFiles();

    return {
      workspaceId: validWorkspaceId,
      sandboxId: sandbox.id,
      hydratedFromStorage,
      ...result,
      files,
    };
  } finally {
    await sandbox.destroy();
    console.log(`[brain] Destroyed sandbox ${sandbox.id}`);
  }
}

export async function getWorkspaceFiles(
  userId: string,
  workspaceId: string
): Promise<WorkspaceFilesResult> {
  const validWorkspaceId = assertValidWorkspaceId(workspaceId);
  const snapshot = await storageProvider.getSnapshot(userId, validWorkspaceId);

  if (snapshot === null) {
    throw new WorkspaceNotFoundError(validWorkspaceId);
  }

  const files = await extractFilesFromTarGz(snapshot);
  return {
    workspaceId: validWorkspaceId,
    files,
  };
}

export async function deleteWorkspace(
  userId: string,
  workspaceId: string
): Promise<DeleteWorkspaceResult> {
  const validWorkspaceId = assertValidWorkspaceId(workspaceId);
  await storageProvider.deleteSnapshot(userId, validWorkspaceId);

  return {
    deleted: true,
    workspaceId: validWorkspaceId,
  };
}
