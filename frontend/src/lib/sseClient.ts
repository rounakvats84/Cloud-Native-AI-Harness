import type { JobStreamEvent } from "../types/api";
import { API_BASE_URL, ApiError, type GetTokenFn } from "./apiClient";

export interface StreamJobHandlers {
  onEvent: (event: JobStreamEvent) => void;
  onError?: (err: Error) => void;
  onClose?: () => void;
}

/**
 * Authenticated Server-Sent Events consumer using fetch() + ReadableStream.
 * Native EventSource does not support Authorization Bearer headers.
 */
export async function streamJobEvents(
  jobId: string,
  getToken: GetTokenFn,
  handlers: StreamJobHandlers,
  abortSignal?: AbortSignal
): Promise<void> {
  try {
    const token = await getToken();
    if (!token) {
      throw new ApiError(401, "Session expired. Please sign in again.");
    }

    const response = await fetch(
      `${API_BASE_URL}/api/jobs/${encodeURIComponent(jobId)}/stream`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "text/event-stream",
        },
        signal: abortSignal,
      }
    );

    if (!response.ok) {
      let message = `Stream connection failed (${response.status})`;
      try {
        const errJson = (await response.json()) as { error?: string };
        if (errJson.error) message = errJson.error;
      } catch {
        // ignore
      }
      throw new ApiError(response.status, message);
    }

    if (!response.body) {
      throw new Error("Streaming response body is not supported in this browser.");
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";

    const processFrame = (rawFrame: string) => {
      const normalized = rawFrame.replace(/\r\n/g, "\n").trim();
      if (!normalized) return;

      const lines = normalized.split("\n");
      let eventType = "";
      const dataLines: string[] = [];

      for (const line of lines) {
        if (line.startsWith(":")) {
          // Heartbeat comment (: ping)
          continue;
        }
        if (line.startsWith("event:")) {
          eventType = line.slice("event:".length).trim();
        } else if (line.startsWith("data:")) {
          dataLines.push(line.slice("data:".length).trim());
        }
      }

      if (dataLines.length === 0) {
        return;
      }

      const dataStr = dataLines.join("\n");
      try {
        const parsed = JSON.parse(dataStr) as JobStreamEvent;
        if (!parsed.type && eventType) {
          (parsed as { type: string }).type = eventType;
        }
        handlers.onEvent(parsed);
      } catch {
        // Ignore malformed SSE payload
      }
    };

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) {
          break;
        }

        buffer += decoder.decode(value, { stream: true });
        buffer = buffer.replace(/\r\n/g, "\n");

        const frames = buffer.split("\n\n");
        buffer = frames.pop() ?? "";

        for (const frame of frames) {
          processFrame(frame);
        }
      }

      // Flush remaining decoded text if stream ended cleanly without trailing blank line
      const remainder = buffer + decoder.decode();
      if (remainder.trim()) {
        processFrame(remainder);
      }
    } finally {
      reader.releaseLock();
    }

    handlers.onClose?.();
  } catch (err: unknown) {
    if (abortSignal?.aborted) {
      handlers.onClose?.();
      return;
    }
    const error = err instanceof Error ? err : new Error(String(err));
    handlers.onError?.(error);
    handlers.onClose?.();
  }
}
