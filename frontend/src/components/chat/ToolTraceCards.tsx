import { useState } from "react";
import type { LiveToolStep, ToolTraceEntry } from "../../types/api";

function getToolIcon(toolName: string): string {
  switch (toolName) {
    case "run_command":
      return "terminal";
    case "edit_file":
      return "edit_document";
    case "write_file":
      return "note_add";
    case "read_file":
      return "description";
    case "list_files":
      return "folder_open";
    case "delete_file":
      return "delete_outline";
    default:
      return "build";
  }
}

function summarizeArgs(toolName: string, rawArgs: string): string {
  try {
    const parsed = JSON.parse(rawArgs) as Record<string, unknown>;
    if (toolName === "run_command" && typeof parsed.command === "string") {
      return `$ ${parsed.command}`;
    }
    if (typeof parsed.path === "string") {
      return parsed.path;
    }
    if (toolName === "list_files") {
      return typeof parsed.path === "string" ? parsed.path : "/workspace";
    }
    return rawArgs;
  } catch {
    return rawArgs || "{}";
  }
}

function parseResultStatus(
  toolName: string,
  resultPreview?: string
): { label: string; isError: boolean } {
  if (!resultPreview) {
    return { label: "ok", isError: false };
  }

  if (toolName === "run_command") {
    const match = resultPreview.match(/"exitCode":\s*(-?\d+)/);
    const timedOut = /"timedOut":\s*true/.test(resultPreview);
    if (timedOut) {
      return { label: "timed out", isError: true };
    }
    if (match) {
      const code = Number(match[1]);
      return { label: `exit ${code}`, isError: code !== 0 };
    }
  }

  if (resultPreview.startsWith("Error")) {
    return { label: "error", isError: true };
  }

  return { label: "ok", isError: false };
}

function formatResultBody(toolName: string, resultPreview: string): string {
  if (toolName === "run_command") {
    try {
      const parsed = JSON.parse(resultPreview) as {
        stdout?: string;
        stderr?: string;
        exitCode?: number;
        timedOut?: boolean;
      };
      const parts: string[] = [];
      if (parsed.stdout) parts.push(parsed.stdout.trimEnd());
      if (parsed.stderr) parts.push(`[stderr]\n${parsed.stderr.trimEnd()}`);
      if (parts.length === 0) {
        return parsed.timedOut
          ? "(command timed out with no output)"
          : `(no output, exit code ${parsed.exitCode ?? 0})`;
      }
      return parts.join("\n");
    } catch {
      return resultPreview;
    }
  }
  return resultPreview;
}

interface SingleToolCardProps {
  toolName: string;
  argumentsJson: string;
  status: "running" | "done";
  resultPreview?: string;
  durationMs?: number;
  defaultCollapsed?: boolean;
}

function SingleToolCard({
  toolName,
  argumentsJson,
  status,
  resultPreview,
  durationMs,
  defaultCollapsed = false,
}: SingleToolCardProps) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const argDisplay = summarizeArgs(toolName, argumentsJson);
  const badge = parseResultStatus(toolName, resultPreview);

  return (
    <div className="space-y-1.5" data-testid={`tool-card-${toolName}`}>
      {/* Card 1: Tool Invocation Card */}
      <div className="rounded-md border border-border-hairline bg-surface p-3 shadow-[0_1px_2px_rgba(28,27,25,0.03)] dark:border-dark-border-hairline dark:bg-dark-surface-elevated">
        <div className="flex items-center justify-between gap-2 mb-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="material-symbols-outlined text-[16px] text-terracotta shrink-0">
              {getToolIcon(toolName)}
            </span>
            <span className="font-mono text-mono-sm font-medium text-on-surface dark:text-dark-on-surface">
              {toolName}
            </span>
          </div>

          {status === "running" ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-terracotta-tint px-2 py-0.5 font-mono text-mono-xs text-terracotta dark:bg-dark-terracotta-tint">
              <span className="h-1.5 w-1.5 rounded-full bg-terracotta animate-pulse" />
              running
            </span>
          ) : (
            durationMs !== undefined && (
              <span className="font-mono text-mono-xs tabular-nums text-text-subtle dark:text-dark-text-muted">
                {durationMs}ms
              </span>
            )
          )}
        </div>

        <div className="rounded-DEFAULT bg-surface-code px-3 py-2 font-mono text-mono-xs text-on-surface overflow-x-auto dark:bg-dark-surface-code dark:text-dark-on-surface">
          <span className="whitespace-pre-wrap break-all">{argDisplay}</span>
        </div>
      </div>

      {/* Card 2: Collapsible Tool Result Card */}
      {status === "done" && resultPreview !== undefined && (
        <div className="rounded-md border border-border-hairline bg-surface-sidebar/70 overflow-hidden dark:border-dark-border-hairline dark:bg-dark-surface">
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-surface-pill-active/50 transition-colors duration-state-change dark:hover:bg-dark-surface-elevated"
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-mono text-mono-xs text-text-muted dark:text-dark-text-muted truncate">
                {toolName}
                {durationMs !== undefined ? ` · ${durationMs}ms` : ""}
              </span>
              <span
                className={`inline-flex items-center rounded-full px-2 py-0.5 font-mono text-[10.5px] font-medium ${
                  badge.isError
                    ? "bg-error-bg text-error dark:bg-[#2E1A1A] dark:text-[#FCA5A5]"
                    : "bg-success-bg text-success dark:bg-dark-success-bg dark:text-dark-success"
                }`}
              >
                {badge.label}
              </span>
            </div>

            <span className="material-symbols-outlined text-[18px] text-text-muted dark:text-dark-text-muted shrink-0">
              {collapsed ? "expand_more" : "expand_less"}
            </span>
          </button>

          {!collapsed && (
            <div className="border-t border-border-hairline bg-surface-code/60 px-3 py-2.5 max-h-56 overflow-y-auto dark:border-dark-border-hairline dark:bg-dark-surface-code/50">
              <pre className="font-mono text-mono-xs text-on-surface/90 whitespace-pre-wrap break-words dark:text-dark-on-surface/90">
                {formatResultBody(toolName, resultPreview)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function PersistedToolTraceList({
  trace,
}: {
  trace: ToolTraceEntry[];
}) {
  if (!trace || trace.length === 0) return null;

  return (
    <div className="space-y-2.5 my-3">
      {trace.map((entry, idx) => (
        <SingleToolCard
          key={`${entry.iteration}_${entry.toolName}_${idx}`}
          toolName={entry.toolName}
          argumentsJson={entry.arguments}
          status="done"
          resultPreview={entry.resultPreview}
          durationMs={entry.durationMs}
          defaultCollapsed={trace.length > 3}
        />
      ))}
    </div>
  );
}

export function LiveToolTraceList({ steps }: { steps: LiveToolStep[] }) {
  if (steps.length === 0) return null;

  return (
    <div className="space-y-2.5 my-3">
      {steps.map((step) => (
        <SingleToolCard
          key={step.id}
          toolName={step.toolName}
          argumentsJson={step.arguments}
          status={step.status}
          resultPreview={step.resultPreview}
          durationMs={step.durationMs}
          defaultCollapsed={false}
        />
      ))}
    </div>
  );
}
