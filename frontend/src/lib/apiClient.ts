import type {
  JobStatusResponse,
  RunAcceptedResponse,
  ThreadMessage,
  ThreadSummary,
  WorkspaceJobLog,
  WorkspaceSummary,
} from "../types/api";

export const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL || "http://localhost:3000"
).replace(/\/+$/, "");

export type GetTokenFn = () => Promise<string | null>;

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly retryAfterSeconds?: number,
    public readonly details?: unknown
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function authFetch<T>(
  path: string,
  getToken: GetTokenFn,
  init: RequestInit = {}
): Promise<T> {
  const token = await getToken();
  if (!token) {
    throw new ApiError(401, "Session expired. Please sign in again.");
  }

  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers,
  });

  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  if (text) {
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsed = { error: text };
    }
  }

  if (!res.ok) {
    const retryHeader = res.headers.get("Retry-After");
    const retryAfterSeconds = retryHeader
      ? Number(retryHeader)
      : typeof parsed.retryAfterSeconds === "number"
        ? parsed.retryAfterSeconds
        : undefined;

    const message =
      typeof parsed.error === "string"
        ? parsed.error
        : `Request failed with status ${res.status}`;

    throw new ApiError(res.status, message, retryAfterSeconds, parsed.details);
  }

  return parsed as T;
}

export async function listWorkspaces(
  getToken: GetTokenFn
): Promise<WorkspaceSummary[]> {
  const data = await authFetch<{ workspaces: WorkspaceSummary[] }>(
    "/api/workspaces",
    getToken
  );
  return data.workspaces;
}

export async function createWorkspace(
  getToken: GetTokenFn,
  input: { slug: string; name?: string }
): Promise<WorkspaceSummary> {
  return authFetch<WorkspaceSummary>("/api/workspaces", getToken, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function deleteWorkspace(
  getToken: GetTokenFn,
  workspaceSlug: string
): Promise<{ deleted: true; workspaceSlug: string }> {
  return authFetch<{ deleted: true; workspaceSlug: string }>(
    `/api/workspaces/${encodeURIComponent(workspaceSlug)}`,
    getToken,
    { method: "DELETE" }
  );
}

export async function getWorkspaceFiles(
  getToken: GetTokenFn,
  workspaceSlug: string
): Promise<{
  workspaceId: string;
  workspaceSlug: string;
  files: Record<string, string>;
}> {
  return authFetch(
    `/api/workspaces/${encodeURIComponent(workspaceSlug)}/files`,
    getToken
  );
}

export async function downloadWorkspaceArchive(
  getToken: GetTokenFn,
  workspaceSlug: string
): Promise<{ blob: Blob; filename: string }> {
  const token = await getToken();
  if (!token) {
    throw new ApiError(401, "Session expired. Please sign in again.");
  }

  const res = await fetch(
    `${API_BASE_URL}/api/workspaces/${encodeURIComponent(workspaceSlug)}/download`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    }
  );

  if (!res.ok) {
    let message = `Download failed (${res.status})`;
    try {
      const json = (await res.json()) as { error?: string };
      if (json.error) message = json.error;
    } catch {
      // ignore
    }
    throw new ApiError(res.status, message);
  }

  const disposition = res.headers.get("Content-Disposition") || "";
  const match = disposition.match(/filename="?([^";]+)"?/i);
  const filename = match?.[1] || `${workspaceSlug}.tar.gz`;
  const blob = await res.blob();
  return { blob, filename };
}

export async function listWorkspaceJobs(
  getToken: GetTokenFn,
  workspaceSlug: string,
  limit = 50
): Promise<WorkspaceJobLog[]> {
  const data = await authFetch<{ jobs: WorkspaceJobLog[] }>(
    `/api/workspaces/${encodeURIComponent(workspaceSlug)}/jobs?limit=${limit}`,
    getToken
  );
  return data.jobs;
}

export async function listThreads(
  getToken: GetTokenFn,
  workspaceSlug: string
): Promise<ThreadSummary[]> {
  const data = await authFetch<{ threads: ThreadSummary[] }>(
    `/api/workspaces/${encodeURIComponent(workspaceSlug)}/threads`,
    getToken
  );
  return data.threads;
}

export async function createThread(
  getToken: GetTokenFn,
  workspaceSlug: string,
  title?: string
): Promise<ThreadSummary> {
  return authFetch<ThreadSummary>(
    `/api/workspaces/${encodeURIComponent(workspaceSlug)}/threads`,
    getToken,
    {
      method: "POST",
      body: JSON.stringify(title ? { title } : {}),
    }
  );
}

export async function getThreadMessages(
  getToken: GetTokenFn,
  workspaceSlug: string,
  threadId: string
): Promise<{
  workspaceId: string;
  workspaceSlug: string;
  threadId: string;
  title: string;
  messages: ThreadMessage[];
}> {
  return authFetch(
    `/api/workspaces/${encodeURIComponent(workspaceSlug)}/threads/${encodeURIComponent(threadId)}/messages`,
    getToken
  );
}

export async function deleteThread(
  getToken: GetTokenFn,
  workspaceSlug: string,
  threadId: string
): Promise<{ deleted: true; threadId: string }> {
  return authFetch(
    `/api/workspaces/${encodeURIComponent(workspaceSlug)}/threads/${encodeURIComponent(threadId)}`,
    getToken,
    { method: "DELETE" }
  );
}

export async function runThread(
  getToken: GetTokenFn,
  workspaceSlug: string,
  threadId: string,
  prompt: string
): Promise<RunAcceptedResponse> {
  return authFetch<RunAcceptedResponse>(
    `/api/workspaces/${encodeURIComponent(workspaceSlug)}/threads/${encodeURIComponent(threadId)}/run`,
    getToken,
    {
      method: "POST",
      body: JSON.stringify({ prompt }),
    }
  );
}

export async function getJobStatus(
  getToken: GetTokenFn,
  jobId: string
): Promise<JobStatusResponse> {
  return authFetch<JobStatusResponse>(
    `/api/jobs/${encodeURIComponent(jobId)}`,
    getToken
  );
}

export async function cancelJob(
  getToken: GetTokenFn,
  jobId: string
): Promise<{ jobId: string; status: "cancelled" | "cancelling" }> {
  return authFetch(
    `/api/jobs/${encodeURIComponent(jobId)}/cancel`,
    getToken,
    { method: "POST" }
  );
}
