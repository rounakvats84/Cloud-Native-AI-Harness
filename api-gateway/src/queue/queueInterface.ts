export interface EnqueueWorkspaceTaskInput {
  userId: string;
  workspaceId: string;
  prompt: string;
  enqueuedAt: string;
}

export interface WorkspaceTaskPayload extends EnqueueWorkspaceTaskInput {
  jobId: string;
}

export interface EnqueueResult {
  jobId: string;
  queuePosition: number;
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
  queuePosition?: number;
  finishedAt?: string;
  result?: WorkspaceTaskResult;
  error?: string;
}

export interface QueueProducer {
  init(): Promise<void>;
  enqueueWorkspaceTask(
    input: EnqueueWorkspaceTaskInput
  ): Promise<EnqueueResult>;
  getJobStatus(
    jobId: string,
    userId: string
  ): Promise<JobStatusResponse | null>;
  isWorkspaceBusy(userId: string, workspaceId: string): Promise<boolean>;
  close(): Promise<void>;
}
