import { JobStatus, MessageRole, Prisma, prisma } from "./_prisma";

export interface ConversationMessage {
  role: "user" | "assistant";
  content: string;
}

export interface CompleteJobInput {
  jobId: string;
  workspaceId: string;
  threadId: string;
  prompt: string;
  r2Key: string;
  sandboxId: string;
  hydratedFromStorage: boolean;
  answer: string;
  iterations: number;
  stoppedReason: "completed" | "max_iterations";
  trace: unknown;
  files: string[];
  promptTokens: number;
  completionTokens: number;
  finishedAt: Date;
}

export interface StaleJobQueueProbe {
  isJobActiveInQueue(jobId: string): Promise<boolean>;
  isJobInQueueOrPending(
    jobId: string,
    userId: string,
    workspaceSlug: string
  ): Promise<boolean>;
}

const STALE_QUEUED_THRESHOLD_MS = 2 * 60 * 1000; // 2 minutes

export async function markJobActive(jobId: string): Promise<void> {
  await prisma.job.updateMany({
    where: { id: jobId },
    data: {
      status: JobStatus.ACTIVE,
      startedAt: new Date(),
    },
  });
}

export async function getThreadHistory(
  threadId: string,
  maxMessages: number
): Promise<ConversationMessage[]> {
  if (maxMessages <= 0) {
    return [];
  }

  // Fetch the most recent N messages, then reverse into chronological order
  const recentRows = await prisma.message.findMany({
    where: { threadId },
    orderBy: { createdAt: "desc" },
    take: maxMessages,
    select: {
      role: true,
      content: true,
    },
  });

  return recentRows.reverse().map((row) => ({
    role: row.role === MessageRole.USER ? "user" : "assistant",
    content: row.content,
  }));
}

export async function completeJobWithMessages(
  input: CompleteJobInput
): Promise<void> {
  const userMsgTimestamp = new Date(input.finishedAt.getTime() - 1);
  const assistantMsgTimestamp = input.finishedAt;

  await prisma.$transaction(async (tx) => {
    await tx.job.update({
      where: { id: input.jobId },
      data: {
        status: JobStatus.COMPLETED,
        sandboxId: input.sandboxId,
        hydratedFromStorage: input.hydratedFromStorage,
        answer: input.answer,
        iterations: input.iterations,
        stoppedReason: input.stoppedReason,
        trace: input.trace as Prisma.InputJsonValue,
        files: input.files,
        promptTokens: input.promptTokens,
        completionTokens: input.completionTokens,
        finishedAt: input.finishedAt,
        error: null,
      },
    });

    // Only append messages if the thread still exists
    const existingThread = await tx.thread.findUnique({
      where: { id: input.threadId },
      select: { id: true },
    });

    if (existingThread) {
      await tx.message.createMany({
        data: [
          {
            threadId: input.threadId,
            jobId: input.jobId,
            role: MessageRole.USER,
            content: input.prompt,
            createdAt: userMsgTimestamp,
          },
          {
            threadId: input.threadId,
            jobId: input.jobId,
            role: MessageRole.ASSISTANT,
            content: input.answer,
            createdAt: assistantMsgTimestamp,
          },
        ],
      });

      await tx.thread.update({
        where: { id: input.threadId },
        data: { updatedAt: input.finishedAt },
      });
    }

    await tx.workspace.update({
      where: { id: input.workspaceId },
      data: {
        r2Key: input.r2Key,
        updatedAt: input.finishedAt,
      },
    });
  });
}

export async function markJobFailed(
  jobId: string,
  errorMessage: string
): Promise<void> {
  await prisma.job.updateMany({
    where: {
      id: jobId,
      status: { in: [JobStatus.QUEUED, JobStatus.ACTIVE] },
    },
    data: {
      status: JobStatus.FAILED,
      error: errorMessage,
      finishedAt: new Date(),
    },
  });
}

export async function markJobCancelled(
  jobId: string,
  reason = "Cancelled by user"
): Promise<void> {
  await prisma.job.updateMany({
    where: {
      id: jobId,
      status: { in: [JobStatus.QUEUED, JobStatus.ACTIVE] },
    },
    data: {
      status: JobStatus.CANCELLED,
      error: reason,
      finishedAt: new Date(),
    },
  });
}

export async function reconcileStaleJobs(
  probe: StaleJobQueueProbe,
  activeGateTtlMs: number
): Promise<{ failedActive: number; failedQueued: number }> {
  const now = Date.now();
  let failedActive = 0;
  let failedQueued = 0;

  // 1. Reconcile stale ACTIVE jobs older than ACTIVE_GATE_TTL_MS no longer active in BullMQ
  const activeCutoff = new Date(now - activeGateTtlMs);
  const staleActiveJobs = await prisma.job.findMany({
    where: {
      status: JobStatus.ACTIVE,
      startedAt: { lt: activeCutoff },
    },
    select: { id: true },
  });

  for (const job of staleActiveJobs) {
    const stillActive = await probe.isJobActiveInQueue(job.id);
    if (!stillActive) {
      await markJobFailed(
        job.id,
        "Worker terminated unexpectedly before completing job."
      );
      failedActive += 1;
    }
  }

  // 2. Reconcile stale QUEUED jobs older than 2 minutes missing from both BullMQ and ws:pending
  const queuedCutoff = new Date(now - STALE_QUEUED_THRESHOLD_MS);
  const staleQueuedJobs = await prisma.job.findMany({
    where: {
      status: JobStatus.QUEUED,
      createdAt: { lt: queuedCutoff },
    },
    select: {
      id: true,
      userId: true,
      workspace: { select: { slug: true } },
    },
  });

  for (const job of staleQueuedJobs) {
    const existsInRedis = await probe.isJobInQueueOrPending(
      job.id,
      job.userId,
      job.workspace.slug
    );
    if (!existsInRedis) {
      await markJobFailed(
        job.id,
        "Job was lost from Redis queue before execution (queue flush or crash)."
      );
      failedQueued += 1;
    }
  }

  if (failedActive > 0 || failedQueued > 0) {
    console.log(
      `[worker:db] Reconciled stale jobs: failedActive=${failedActive}, failedQueued=${failedQueued}`
    );
  }

  return { failedActive, failedQueued };
}
