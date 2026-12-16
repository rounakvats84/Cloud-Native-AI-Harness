import { useState } from "react";
import type { JobDbStatus, WorkspaceJobLog } from "../../types/api";

interface JobLogsPanelProps {
  jobs: WorkspaceJobLog[];
  loading: boolean;
}

function statusPillClass(status: JobDbStatus): string {
  switch (status) {
    case "COMPLETED":
      return "bg-success-bg text-success dark:bg-dark-success-bg dark:text-dark-success";
    case "FAILED":
      return "bg-error-bg text-error dark:bg-[#2E1A1A] dark:text-[#FCA5A5]";
    case "CANCELLED":
      return "bg-surface-code text-text-muted dark:bg-dark-surface-code dark:text-dark-text-muted";
    case "ACTIVE":
    case "QUEUED":
    default:
      return "bg-terracotta-tint text-terracotta dark:bg-dark-terracotta-tint";
  }
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return iso;
  }
}

export function JobLogsPanel({ jobs, loading }: JobLogsPanelProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);

  if (loading && jobs.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center p-6 text-body-sm text-text-muted dark:text-dark-text-muted">
        Loading job logs...
      </div>
    );
  }

  if (jobs.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
        <span className="material-symbols-outlined mb-2 text-[24px] text-text-subtle dark:text-dark-text-muted">
          receipt_long
        </span>
        <p className="text-body-sm text-text-muted dark:text-dark-text-muted">
          No jobs executed in this workspace yet.
        </p>
      </div>
    );
  }

  return (
    <div
      className="flex-1 overflow-y-auto p-3 space-y-2.5"
      data-testid="job-logs-panel"
    >
      {jobs.map((job) => {
        const isExpanded = expandedId === job.id;
        const trace = Array.isArray(job.trace) ? job.trace : [];

        return (
          <div
            key={job.id}
            data-testid={`job-log-card-${job.id}`}
            className="rounded-md border border-border-hairline bg-surface p-3 dark:border-dark-border-hairline dark:bg-dark-surface-elevated"
          >
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span
                className={`inline-flex items-center rounded-full px-2 py-0.5 font-mono text-[10.5px] font-medium ${statusPillClass(
                  job.status
                )}`}
              >
                {job.status}
              </span>
              <span className="font-mono text-[11px] text-text-subtle dark:text-dark-text-muted">
                {formatTime(job.createdAt)}
              </span>
            </div>

            <p className="line-clamp-2 text-body-sm text-on-surface dark:text-dark-on-surface mb-2">
              {job.prompt}
            </p>

            <div className="flex flex-wrap items-center gap-2.5 font-mono text-[11px] text-text-muted dark:text-dark-text-muted">
              {job.iterations !== null && <span>{job.iterations} iter</span>}
              {job.promptTokens !== null && job.completionTokens !== null && (
                <span>
                  {job.promptTokens}↑ / {job.completionTokens}↓ tok
                </span>
              )}
              {job.files.length > 0 && <span>{job.files.length} files</span>}
            </div>

            {job.error && (
              <div className="mt-2 rounded-sm bg-error-bg px-2 py-1 font-mono text-[11px] text-error dark:bg-[#2E1A1A] dark:text-[#FCA5A5]">
                {job.error}
              </div>
            )}

            {trace.length > 0 && (
              <div className="mt-2 pt-2 border-t border-border-hairline dark:border-dark-border-hairline">
                <button
                  type="button"
                  onClick={() => setExpandedId(isExpanded ? null : job.id)}
                  className="flex w-full items-center justify-between text-label-xs font-medium text-text-muted hover:text-on-surface dark:text-dark-text-muted dark:hover:text-dark-on-surface"
                >
                  <span>
                    {trace.length} tool {trace.length === 1 ? "step" : "steps"}
                  </span>
                  <span className="material-symbols-outlined text-[16px]">
                    {isExpanded ? "expand_less" : "expand_more"}
                  </span>
                </button>

                {isExpanded && (
                  <div className="mt-2 space-y-1.5">
                    {trace.map((step, idx) => (
                      <div
                        key={`${job.id}_${idx}`}
                        className="rounded-sm bg-surface-code px-2 py-1.5 font-mono text-[11px] dark:bg-dark-surface-code"
                      >
                        <div className="flex items-center justify-between text-on-surface dark:text-dark-on-surface">
                          <span className="font-medium text-terracotta">
                            {step.toolName}
                          </span>
                          <span className="text-text-subtle dark:text-dark-text-muted">
                            {step.durationMs}ms
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-text-muted dark:text-dark-text-muted">
                          {step.arguments}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
