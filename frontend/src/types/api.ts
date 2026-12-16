export interface WorkspaceSummary {
  id: string;
  userId: string;
  slug: string;
  name: string;
  r2Key: string | null;
  createdAt: string;
  updatedAt: string;
  _count: {
    threads: number;
    jobs: number;
  };
}

export interface ThreadSummary {
  id: string;
  workspaceId: string;
  userId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  _count: {
    messages: number;
    jobs: number;
  };
}

export interface ToolTraceEntry {
  iteration: number;
  toolName: string;
  arguments: string;
  resultPreview: string;
  durationMs: number;
}

export type JobDbStatus =
  | "QUEUED"
  | "ACTIVE"
  | "COMPLETED"
  | "FAILED"
  | "CANCELLED";

export type JobApiStatus =
  | "queued"
  | "active"
  | "completed"
  | "failed"
  | "cancelled";

export interface LinkedJobSummary {
  id: string;
  status: JobDbStatus;
  iterations: number | null;
  stoppedReason: string | null;
  trace: ToolTraceEntry[] | null;
  files: string[];
  promptTokens: number | null;
  completionTokens: number | null;
  error: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface ThreadMessage {
  id: string;
  role: "USER" | "ASSISTANT";
  content: string;
  jobId: string | null;
  createdAt: string;
  job: LinkedJobSummary | null;
}

export interface WorkspaceJobLog {
  id: string;
  workspaceId: string;
  threadId: string | null;
  prompt: string;
  status: JobDbStatus;
  sandboxId: string | null;
  hydratedFromStorage: boolean | null;
  answer: string | null;
  iterations: number | null;
  stoppedReason: string | null;
  trace: ToolTraceEntry[] | null;
  files: string[];
  promptTokens: number | null;
  completionTokens: number | null;
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface WorkspaceTaskResult {
  workspaceId: string;
  workspaceSlug: string;
  threadId: string;
  sandboxId: string;
  hydratedFromStorage: boolean;
  answer: string;
  iterations: number;
  stoppedReason: "completed" | "max_iterations";
  trace: ToolTraceEntry[];
  files: string[];
  promptTokens: number;
  completionTokens: number;
  completedAt: string;
}

export interface RunAcceptedResponse {
  jobId: string;
  workspaceId: string;
  workspaceSlug: string;
  threadId: string;
  status: "queued";
  queuePosition: number;
  statusUrl: string;
}

export interface JobStatusResponse {
  jobId: string;
  workspaceId: string;
  workspaceSlug?: string;
  threadId?: string | null;
  status: JobApiStatus;
  createdAt: string;
  startedAt?: string;
  queuePosition?: number;
  finishedAt?: string;
  result?: WorkspaceTaskResult;
  error?: string;
}

export type JobStreamEvent =
  | {
      type: "job_queued";
      jobId: string;
      workspaceSlug?: string;
      threadId?: string;
      queuePosition?: number;
      timestamp: string;
    }
  | {
      type: "job_started";
      jobId: string;
      workspaceSlug?: string;
      threadId?: string;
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
      workspaceSlug?: string;
      threadId?: string;
      result?: WorkspaceTaskResult;
      timestamp: string;
    }
  | {
      type: "job_failed";
      jobId: string;
      workspaceSlug?: string;
      threadId?: string;
      error: string;
      timestamp: string;
    }
  | {
      type: "job_cancelled";
      jobId: string;
      workspaceSlug?: string;
      threadId?: string;
      reason: string;
      timestamp: string;
    };

export interface LiveToolStep {
  id: string;
  iteration: number;
  toolName: string;
  arguments: string;
  status: "running" | "done";
  resultPreview?: string;
  durationMs?: number;
}

export interface LiveRunState {
  jobId: string;
  workspaceSlug: string;
  threadId: string;
  prompt: string;
  status: "queued" | "active" | "cancelling";
  queuePosition?: number;
  currentIteration: number;
  maxIterations: number;
  activeToolName?: string;
  steps: LiveToolStep[];
  streamedAnswer: string;
  abortController: AbortController;
}
