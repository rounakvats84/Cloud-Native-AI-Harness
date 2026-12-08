export interface WorkspaceTaskPayload {
  userId: string;
  workspaceId: string;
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
  sandboxId: string;
  hydratedFromStorage: boolean;
  answer: string;
  iterations: number;
  stoppedReason: "completed" | "max_iterations";
  trace: ToolTraceEntry[];
  files: string[];
  completedAt: string;
}

export type JobState = "queued" | "active" | "completed" | "failed";

export interface JobStatusResponse {
  jobId: string;
  workspaceId: string;
  status: JobState;
  createdAt: string;
  finishedAt?: string;
  result?: WorkspaceTaskResult;
  error?: string;
}

export interface QueueProducer {
  init(): Promise<void>;
  enqueueWorkspaceTask(
    payload: WorkspaceTaskPayload
  ): Promise<{ jobId: string }>;
  getJobStatus(
    jobId: string,
    userId: string
  ): Promise<JobStatusResponse | null>;
  close(): Promise<void>;
}
