import { useEffect, useRef } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { LiveRunState, ThreadMessage } from "../../types/api";
import { LiveToolTraceList, PersistedToolTraceList } from "./ToolTraceCards";

interface MessageFeedProps {
  messages: ThreadMessage[];
  liveRun: LiveRunState | null;
  loading: boolean;
  workspaceSlug: string | null;
  onQuickPrompt?: (prompt: string) => void;
}

export function MessageFeed({
  messages,
  liveRun,
  loading,
  workspaceSlug,
  onQuickPrompt,
}: MessageFeedProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const pinnedRef = useRef(true);

  const handleScroll = () => {
    const el = containerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    pinnedRef.current = distanceFromBottom < 120;
  };

  useEffect(() => {
    if (pinnedRef.current) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages.length, liveRun?.steps.length, liveRun?.streamedAnswer]);

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <div className="flex items-center gap-2 text-body-sm text-text-muted dark:text-dark-text-muted">
          <span className="h-2 w-2 rounded-full bg-terracotta animate-pulse" />
          <span>Loading conversation...</span>
        </div>
      </div>
    );
  }

  const isEmpty = messages.length === 0 && !liveRun;

  return (
    <div
      ref={containerRef}
      onScroll={handleScroll}
      className="flex-1 overflow-y-auto px-4 sm:px-6 py-6"
    >
      <div className="mx-auto w-full max-w-[760px] space-y-6 pb-6">
        {isEmpty ? (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-lg border border-border-hairline bg-surface-sidebar text-terracotta dark:border-dark-border-hairline dark:bg-dark-surface-elevated">
              <span className="material-symbols-outlined text-[24px]">
                terminal
              </span>
            </div>
            <h2 className="text-title-lg text-on-surface dark:text-dark-on-surface">
              {workspaceSlug
                ? `Ready in ${workspaceSlug}`
                : "Create or select a workspace"}
            </h2>
            <p className="mt-2 max-w-md text-body-sm text-text-muted dark:text-dark-text-muted">
              Prompt the coding agent to scaffold code, run{" "}
              <code className="rounded bg-surface-code px-1.5 py-0.5 font-mono text-mono-xs dark:bg-dark-surface-code">
                node --test
              </code>{" "}
              inside an isolated{" "}
              <code className="rounded bg-surface-code px-1.5 py-0.5 font-mono text-mono-xs dark:bg-dark-surface-code">
                node:26-alpine
              </code>{" "}
              sandbox, and persist changes to Cloudflare R2.
            </p>

            {workspaceSlug && onQuickPrompt && (
              <div className="mt-6 grid w-full max-w-lg grid-cols-1 sm:grid-cols-2 gap-2.5 text-left">
                {[
                  "List existing files in the workspace and summarize the project structure.",
                  "Create a Node.js module with unit tests using node:test and verify they pass.",
                ].map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    onClick={() => onQuickPrompt(sample)}
                    className="rounded-md border border-border-hairline bg-surface-sidebar/70 p-3 text-label-sm text-text-muted hover:border-terracotta/40 hover:text-on-surface transition-colors duration-state-change dark:border-dark-border-hairline dark:bg-dark-surface-elevated dark:text-dark-text-muted dark:hover:text-dark-on-surface"
                  >
                    {sample}
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <>
            {messages.map((msg) => {
              if (msg.role === "USER") {
                return (
                  <div key={msg.id} className="flex justify-end">
                    <div className="max-w-[82%] rounded-lg rounded-br-sm border border-border-hairline/70 bg-surface-user-bubble px-4 py-3 text-body-md text-on-surface whitespace-pre-wrap dark:border-dark-border-hairline dark:bg-dark-surface-code dark:text-dark-on-surface">
                      {msg.content}
                    </div>
                  </div>
                );
              }

              const trace = msg.job?.trace ?? [];

              return (
                <div key={msg.id} className="space-y-3">
                  {trace.length > 0 && <PersistedToolTraceList trace={trace} />}

                  <div className="harness-prose text-on-surface dark:text-dark-on-surface">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>
                      {msg.content}
                    </ReactMarkdown>
                  </div>

                  {msg.job && (
                    <div className="flex flex-wrap items-center gap-3 pt-0.5 font-mono text-mono-xs text-text-subtle dark:text-dark-text-muted">
                      {msg.job.iterations !== null && (
                        <span>{msg.job.iterations} iter</span>
                      )}
                      {msg.job.promptTokens !== null &&
                        msg.job.completionTokens !== null && (
                          <span>
                            {msg.job.promptTokens + msg.job.completionTokens}{" "}
                            tokens
                          </span>
                        )}
                      {msg.job.files.length > 0 && (
                        <span>
                          {msg.job.files.length}{" "}
                          {msg.job.files.length === 1 ? "file" : "files"}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            {/* Live In-Flight SSE Run */}
            {liveRun && (
              <div className="space-y-4" data-testid="live-run-block">
                {liveRun.prompt && (
                  <div className="flex justify-end">
                    <div className="max-w-[82%] rounded-lg rounded-br-sm border border-border-hairline/70 bg-surface-user-bubble px-4 py-3 text-body-md text-on-surface whitespace-pre-wrap dark:border-dark-border-hairline dark:bg-dark-surface-code dark:text-dark-on-surface">
                      {liveRun.prompt}
                    </div>
                  </div>
                )}

                {liveRun.steps.length > 0 && (
                  <LiveToolTraceList steps={liveRun.steps} />
                )}

                {liveRun.streamedAnswer && (
                  <div
                    className="harness-prose text-on-surface dark:text-dark-on-surface"
                    data-testid="live-streamed-markdown"
                  >
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>
                      {liveRun.streamedAnswer}
                    </ReactMarkdown>
                  </div>
                )}

                {/* Live Status Row */}
                <div className="flex items-center gap-2 font-mono text-mono-xs text-text-muted dark:text-dark-text-muted">
                  <span className="h-2 w-2 rounded-full bg-terracotta animate-pulse" />
                  <span>
                    {liveRun.status === "cancelling"
                      ? "Cancelling sandbox run..."
                      : liveRun.status === "queued"
                        ? liveRun.queuePosition && liveRun.queuePosition > 0
                          ? `Queued at position #${liveRun.queuePosition}...`
                          : "Queued for worker..."
                        : liveRun.activeToolName
                          ? `Running ${liveRun.activeToolName}...`
                          : liveRun.streamedAnswer
                            ? "Streaming response..."
                            : "Thinking..."}
                  </span>
                </div>
              </div>
            )}
          </>
        )}
        <div ref={bottomRef} />
      </div>
    </div>
  );
}
