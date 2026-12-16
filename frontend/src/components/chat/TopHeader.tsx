import type { LiveRunState } from "../../types/api";

interface TopHeaderProps {
  sidebarCollapsed: boolean;
  onExpandSidebar: () => void;
  workspaceSlug: string | null;
  threadTitle: string | null;
  liveRun: LiveRunState | null;
  drawerOpen: boolean;
  fileCount: number;
  onToggleDrawer: () => void;
}

export function TopHeader({
  sidebarCollapsed,
  onExpandSidebar,
  workspaceSlug,
  threadTitle,
  liveRun,
  drawerOpen,
  fileCount,
  onToggleDrawer,
}: TopHeaderProps) {
  return (
    <header className="flex h-[52px] shrink-0 items-center justify-between gap-3 border-b border-border-hairline bg-surface/95 px-4 backdrop-blur-sm dark:border-dark-border-hairline dark:bg-dark-surface/95">
      {/* Left: Expand sidebar + Breadcrumb */}
      <div className="flex min-w-0 items-center gap-2">
        {sidebarCollapsed && (
          <button
            type="button"
            onClick={onExpandSidebar}
            title="Expand sidebar"
            aria-label="Expand sidebar"
            className="inline-flex h-8 w-8 items-center justify-center rounded-DEFAULT text-text-muted hover:bg-surface-pill-active hover:text-on-surface transition-colors duration-state-change dark:text-dark-text-muted dark:hover:bg-dark-surface-code dark:hover:text-dark-on-surface"
          >
            <span className="material-symbols-outlined text-[18px]">
              dock_to_left
            </span>
          </button>
        )}

        <div className="flex min-w-0 items-center gap-1.5 text-body-sm">
          <span className="truncate font-mono text-mono-sm font-medium text-text-muted dark:text-dark-text-muted">
            {workspaceSlug ?? "workspace"}
          </span>
          {threadTitle && (
            <>
              <span className="text-text-subtle dark:text-dark-text-muted/60">
                /
              </span>
              <span className="truncate font-medium text-on-surface dark:text-dark-on-surface">
                {threadTitle}
              </span>
            </>
          )}
        </div>
      </div>

      {/* Right: Runtime Status Pills + Files Drawer Toggle */}
      <div className="flex shrink-0 items-center gap-2">
        {liveRun ? (
          <div className="hidden sm:flex items-center gap-1.5">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-terracotta/30 bg-terracotta-tint px-2.5 py-1 font-mono text-mono-xs font-medium text-terracotta dark:border-terracotta/35 dark:bg-dark-terracotta-tint">
              <span className="h-1.5 w-1.5 rounded-full bg-terracotta animate-pulse" />
              {liveRun.status === "cancelling"
                ? "Cancelling..."
                : liveRun.status === "queued"
                  ? `Queued${liveRun.queuePosition ? ` · #${liveRun.queuePosition}` : ""}`
                  : "Running · node:26-alpine"}
            </span>
            {liveRun.status === "active" && liveRun.currentIteration > 0 && (
              <span className="inline-flex items-center rounded-full border border-border-hairline bg-surface-sidebar px-2.5 py-1 font-mono text-mono-xs tabular-nums text-text-muted dark:border-dark-border-hairline dark:bg-dark-surface-elevated dark:text-dark-text-muted">
                Iter {liveRun.currentIteration}/{liveRun.maxIterations}
              </span>
            )}
          </div>
        ) : (
          <span className="hidden sm:inline-flex items-center gap-1.5 rounded-full border border-border-hairline bg-surface-sidebar px-2.5 py-1 font-mono text-mono-xs text-text-muted dark:border-dark-border-hairline dark:bg-dark-surface-elevated dark:text-dark-text-muted">
            <span className="h-1.5 w-1.5 rounded-full bg-success dark:bg-dark-success" />
            Idle · node:26-alpine
          </span>
        )}

        <button
          type="button"
          onClick={onToggleDrawer}
          data-testid="toggle-drawer-btn"
          className={`inline-flex items-center gap-1.5 rounded-DEFAULT border px-2.5 py-1.5 text-label-sm font-medium transition-colors duration-state-change ${
            drawerOpen
              ? "border-terracotta/40 bg-terracotta-tint text-terracotta dark:border-terracotta/40 dark:bg-dark-terracotta-tint"
              : "border-border-hairline bg-surface text-on-surface hover:bg-surface-pill-active dark:border-dark-border-hairline dark:bg-dark-surface-elevated dark:text-dark-on-surface dark:hover:bg-dark-surface-code"
          }`}
        >
          <span className="material-symbols-outlined text-[16px]">
            folder_open
          </span>
          <span className="hidden md:inline">Workspace Files</span>
          {fileCount > 0 && (
            <span className="rounded-full bg-surface-code px-1.5 py-0.2 font-mono text-[10.5px] tabular-nums text-text-muted dark:bg-dark-surface-code dark:text-dark-text-muted">
              {fileCount}
            </span>
          )}
        </button>
      </div>
    </header>
  );
}
