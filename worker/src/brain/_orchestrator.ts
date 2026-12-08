import { env } from "../config";
import { createLlmClient, runAgentLoop } from "../harness";
import {
  acquireWorkspaceLock,
  type WorkspaceTaskPayload,
  type WorkspaceTaskResult,
} from "../queue";
import { sandboxProvider } from "../sandbox";
import { storageProvider, validateWorkspaceId } from "../storage";

const llmClient = createLlmClient();

export async function executeWorkspaceJob(
  payload: WorkspaceTaskPayload
): Promise<WorkspaceTaskResult> {
  const validWorkspaceId = validateWorkspaceId(payload.workspaceId);
  const lock = await acquireWorkspaceLock(payload.userId, validWorkspaceId);

  try {
    const sandbox = await sandboxProvider.create();
    console.log(
      `[brain] Created sandbox ${sandbox.id} for user=${payload.userId} workspace=${validWorkspaceId}`
    );

    try {
      const snapshot = await storageProvider.getSnapshot(
        payload.userId,
        validWorkspaceId
      );
      const hydratedFromStorage = snapshot !== null;

      if (snapshot !== null) {
        await sandbox.importArchive(snapshot);
      }

      const result = await runAgentLoop(payload.prompt, sandbox, {
        client: llmClient,
        model: env.LLM_MODEL,
        maxIterations: env.MAX_ITERATIONS,
      });

      const updatedArchive = await sandbox.exportArchive();
      await storageProvider.putSnapshot(
        payload.userId,
        validWorkspaceId,
        updatedArchive
      );

      const files = await sandbox.listFiles();

      return {
        workspaceId: validWorkspaceId,
        sandboxId: sandbox.id,
        hydratedFromStorage,
        ...result,
        files,
        completedAt: new Date().toISOString(),
      };
    } finally {
      await sandbox.destroy();
      console.log(`[brain] Destroyed sandbox ${sandbox.id}`);
    }
  } finally {
    await lock.release();
  }
}
