import { env } from "../config";
import {
  completeJobWithMessages,
  getThreadHistory,
  markJobActive,
} from "../db";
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
  const validWorkspaceSlug = validateWorkspaceId(payload.workspaceSlug);
  const lock = await acquireWorkspaceLock(payload.userId, validWorkspaceSlug);

  try {
    await markJobActive(payload.jobId);

    const sandbox = await sandboxProvider.create();
    console.log(
      `[brain] Created sandbox ${sandbox.id} for user=${payload.userId} workspace=${validWorkspaceSlug} thread=${payload.threadId}`
    );

    try {
      const snapshot = await storageProvider.getSnapshot(
        payload.userId,
        validWorkspaceSlug
      );
      const hydratedFromStorage = snapshot !== null;

      if (snapshot !== null) {
        await sandbox.importArchive(snapshot);
      }

      // Load clean multi-turn conversational history for this specific thread
      const history = await getThreadHistory(
        payload.threadId,
        env.MAX_HISTORY_MESSAGES
      );

      const result = await runAgentLoop(
        payload.prompt,
        sandbox,
        {
          client: llmClient,
          model: env.LLM_MODEL,
          maxIterations: env.MAX_ITERATIONS,
        },
        history
      );

      const updatedArchive = await sandbox.exportArchive();
      await storageProvider.putSnapshot(
        payload.userId,
        validWorkspaceSlug,
        updatedArchive
      );

      const files = await sandbox.listFiles();
      const finishedAt = new Date();
      const r2Key = `workspaces/${payload.userId}/${validWorkspaceSlug}/snapshot.tar.gz`;

      // Atomically persist completed Job + USER/ASSISTANT Messages + Workspace/Thread metadata
      await completeJobWithMessages({
        jobId: payload.jobId,
        workspaceId: payload.workspaceId,
        threadId: payload.threadId,
        prompt: payload.prompt,
        r2Key,
        sandboxId: sandbox.id,
        hydratedFromStorage,
        answer: result.answer,
        iterations: result.iterations,
        stoppedReason: result.stoppedReason,
        trace: result.trace,
        files,
        promptTokens: result.promptTokens,
        completionTokens: result.completionTokens,
        finishedAt,
      });

      return {
        workspaceId: payload.workspaceId,
        workspaceSlug: validWorkspaceSlug,
        threadId: payload.threadId,
        sandboxId: sandbox.id,
        hydratedFromStorage,
        ...result,
        files,
        completedAt: finishedAt.toISOString(),
      };
    } finally {
      await sandbox.destroy();
      console.log(`[brain] Destroyed sandbox ${sandbox.id}`);
    }
  } finally {
    await lock.release();
  }
}
