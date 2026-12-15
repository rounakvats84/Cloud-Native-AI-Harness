export interface WorkspaceTaskPayload {
  jobId: string;
  userId: string;
  workspaceId: string;
  workspaceSlug: string;
  threadId: string;
  prompt: string;
  enqueuedAt: string;
}

export interface ToolTraceEntry {
  iteration: number;
  toolName: string;
  arguments: string;
  resultPreview: string;
  durationMs: number;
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

export interface WorkerStats {
  isRunning: boolean;
  activeJobs: number;
  completedJobs: number;
  failedJobs: number;
}

export interface WorkspaceLockHandle {
  readonly key: string;
  release(): Promise<void>;
}

export type WorkspaceJobProcessor = (
  payload: WorkspaceTaskPayload
) => Promise<WorkspaceTaskResult>;

export interface QueueConsumer {
  start(): Promise<void>;
  stop(): Promise<void>;
  getStats(): WorkerStats;
}
