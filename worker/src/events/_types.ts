export class JobCancelledError extends Error {
  constructor(message = "Cancelled by user") {
    super(message);
    this.name = "JobCancelledError";
  }
}

export type JobStreamEvent =
  | {
      type: "job_queued";
      jobId: string;
      workspaceSlug: string;
      threadId: string;
      queuePosition?: number;
      timestamp: string;
    }
  | {
      type: "job_started";
      jobId: string;
      workspaceSlug: string;
      threadId: string;
      timestamp: string;
    }
  | {
      type: "iteration_start";
      jobId: string;
      iteration: number;
      maxIterations: number;
      timestamp: string;
    }
  | {
      type: "tool_start";
      jobId: string;
      iteration: number;
      toolName: string;
      arguments: string;
      timestamp: string;
    }
  | {
      type: "tool_end";
      jobId: string;
      iteration: number;
      toolName: string;
      resultPreview: string;
      durationMs: number;
      timestamp: string;
    }
  | {
      type: "llm_token";
      jobId: string;
      iteration: number;
      delta: string;
      timestamp: string;
    }
  | {
      type: "job_completed";
      jobId: string;
      workspaceSlug: string;
      threadId: string;
      result: unknown;
      timestamp: string;
    }
  | {
      type: "job_failed";
      jobId: string;
      workspaceSlug: string;
      threadId: string;
      error: string;
      timestamp: string;
    }
  | {
      type: "job_cancelled";
      jobId: string;
      workspaceSlug: string;
      threadId: string;
      reason: string;
      timestamp: string;
    };
