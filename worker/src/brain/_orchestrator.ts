import { env } from "../config";
import {
  completeJobWithMessages,
  getThreadHistory,
  markJobActive,
  markJobCancelled,
} from "../db";
import {
  clearJobCancelFlag,
  isJobCancelRequested,
  JobCancelledError,
  publishJobEvent,
  watchJobCancel,
} from "../events";
import { createLlmClient, runAgentLoop } from "../harness";
import {
  acquireWorkspaceLock,
  type WorkspaceTaskPayload,
  type WorkspaceTaskResult,
} from "../queue";
import { sandboxProvider, type Sandbox } from "../sandbox";
import { storageProvider, validateWorkspaceId } from "../storage";

const llmClient = createLlmClient();

export async function executeWorkspaceJob(
  payload: WorkspaceTaskPayload
): Promise<WorkspaceTaskResult> {
  const validWorkspaceSlug = validateWorkspaceId(payload.workspaceSlug);
  const lock = await acquireWorkspaceLock(payload.userId, validWorkspaceSlug);

  let sandbox: Sandbox | null = null;
  let unwatchCancel: (() => Promise<void>) | null = null;
  const abortController = new AbortController();

  const handleCancellation = async (reason = "Cancelled by user") => {
    // Never upload partial R2 snapshots or write incomplete turns to Message
    await markJobCancelled(payload.jobId, reason);
    await publishJobEvent({
      type: "job_cancelled",
      jobId: payload.jobId,
      workspaceSlug: validWorkspaceSlug,
      threadId: payload.threadId,
      reason,
      timestamp: new Date().toISOString(),
    });
    await clearJobCancelFlag(payload.jobId);
  };

  try {
    // Check if cancellation arrived before worker picked up the job
    if (await isJobCancelRequested(payload.jobId)) {
      await handleCancellation("Cancelled by user");
      throw new JobCancelledError();
    }

    // Subscribe to live cancellation control channel
    unwatchCancel = await watchJobCancel(payload.jobId, () => {
      if (!abortController.signal.aborted) {
        console.log(`[brain] Cancel signal received for job=${payload.jobId}`);
        abortController.abort();
        if (sandbox) {
          void sandbox.destroy();
        }
      }
    });

    // Re-check cancel flag right after subscribing to eliminate race window
    if (await isJobCancelRequested(payload.jobId)) {
      abortController.abort();
      await handleCancellation("Cancelled by user");
      throw new JobCancelledError();
    }

    await markJobActive(payload.jobId);
    await publishJobEvent({
      type: "job_started",
      jobId: payload.jobId,
      workspaceSlug: validWorkspaceSlug,
      threadId: payload.threadId,
      timestamp: new Date().toISOString(),
    });

    sandbox = await sandboxProvider.create();
    console.log(
      `[brain] Created sandbox ${sandbox.id} for user=${payload.userId} workspace=${validWorkspaceSlug} thread=${payload.threadId}`
    );

    if (abortController.signal.aborted) {
      throw new JobCancelledError();
    }

    const snapshot = await storageProvider.getSnapshot(
      payload.userId,
      validWorkspaceSlug
    );
    const hydratedFromStorage = snapshot !== null;

    if (snapshot !== null) {
      await sandbox.importArchive(snapshot);
    }

    if (abortController.signal.aborted) {
      throw new JobCancelledError();
    }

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
      {
        history,
        signal: abortController.signal,
        callbacks: {
          onIterationStart: (iteration, maxIterations) => {
            void publishJobEvent({
              type: "iteration_start",
              jobId: payload.jobId,
              iteration,
              maxIterations,
              timestamp: new Date().toISOString(),
            });
          },
          onToolStart: (iteration, toolName, args) => {
            void publishJobEvent({
              type: "tool_start",
              jobId: payload.jobId,
              iteration,
              toolName,
              arguments: args,
              timestamp: new Date().toISOString(),
            });
          },
          onToolEnd: (iteration, toolName, resultPreview, durationMs) => {
            void publishJobEvent({
              type: "tool_end",
              jobId: payload.jobId,
              iteration,
              toolName,
              resultPreview,
              durationMs,
              timestamp: new Date().toISOString(),
            });
          },
          onLlmToken: (iteration, delta) => {
            void publishJobEvent({
              type: "llm_token",
              jobId: payload.jobId,
              iteration,
              delta,
              timestamp: new Date().toISOString(),
            });
          },
        },
      }
    );

    // Final abort check before persisting R2 archive & Neon transaction
    if (abortController.signal.aborted) {
      throw new JobCancelledError();
    }

    const updatedArchive = await sandbox.exportArchive();
    await storageProvider.putSnapshot(
      payload.userId,
      validWorkspaceSlug,
      updatedArchive
    );

    const files = await sandbox.listFiles();
    const finishedAt = new Date();
    const r2Key = `workspaces/${payload.userId}/${validWorkspaceSlug}/snapshot.tar.gz`;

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

    const taskResult: WorkspaceTaskResult = {
      workspaceId: payload.workspaceId,
      workspaceSlug: validWorkspaceSlug,
      threadId: payload.threadId,
      sandboxId: sandbox.id,
      hydratedFromStorage,
      ...result,
      files,
      completedAt: finishedAt.toISOString(),
    };

    await publishJobEvent({
      type: "job_completed",
      jobId: payload.jobId,
      workspaceSlug: validWorkspaceSlug,
      threadId: payload.threadId,
      result: taskResult,
      timestamp: finishedAt.toISOString(),
    });

    return taskResult;
  } catch (err: unknown) {
    if (err instanceof JobCancelledError || abortController.signal.aborted) {
      await handleCancellation("Cancelled by user");
      throw new JobCancelledError();
    }
    throw err;
  } finally {
    if (unwatchCancel) {
      await unwatchCancel();
    }
    if (sandbox) {
      const destroyedId = sandbox.id;
      await sandbox.destroy();
      console.log(`[brain] Destroyed sandbox ${destroyedId}`);
    }
    await lock.release();
  }
}
