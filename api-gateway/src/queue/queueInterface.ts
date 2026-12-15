import crypto from "crypto";

export function generateJobId(): string {
  return `job_${crypto.randomUUID()}`;
}

export interface WorkspaceTaskPayload {
  jobId: string;
  userId: string;
  workspaceId: string;
  workspaceSlug: string;
  threadId: string;
  prompt: string;
  enqueuedAt: string;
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

export type JobState =
  | "queued"
  | "active"
  | "completed"
  | "failed"
  | "cancelled";

export interface JobStatusResponse {
  jobId: string;
  workspaceId: string;
  workspaceSlug?: string;
  threadId?: string | null;
  status: JobState;
  createdAt: string;
  startedAt?: string;
  queuePosition?: number;
  finishedAt?: string;
  result?: WorkspaceTaskResult;
  error?: string;
}

export interface CancelJobParams {
  jobId: string;
  userId: string;
  workspaceSlug: string;
}

export interface CancelJobResult {
  state: "cancelled" | "cancelling";
}

export interface QueueProducer {
  init(): Promise<void>;
  enqueueWorkspaceTask(payload: WorkspaceTaskPayload): Promise<EnqueueResult>;
  getJobStatus(
    jobId: string,
    userId: string
  ): Promise<JobStatusResponse | null>;
  cancelJob(params: CancelJobParams): Promise<CancelJobResult>;
  isWorkspaceBusy(userId: string, workspaceSlug: string): Promise<boolean>;
  close(): Promise<void>;
}
