import { useEffect, useMemo, useRef, useState } from "react";
import { useTheme } from "../../context/ThemeContext";
import { groupThreadsByTime } from "../../lib/timeGroups";
import type {
  LiveRunState,
  ThreadSummary,
  WorkspaceSummary,
} from "../../types/api";

interface LeftSidebarProps {
  workspaces: WorkspaceSummary[];
  activeWorkspace: WorkspaceSummary | null;
  threads: ThreadSummary[];
  activeThreadId: string | null;
  liveRunsByThread: Map<string, LiveRunState>;
  userName: string;
  userEmail: string;
  userInitial: string;
  onSelectWorkspace: (slug: string) => void;
  onOpenNewWorkspace: () => void;
  onRequestDeleteWorkspace: (workspace: WorkspaceSummary) => void;
  onNewChat: () => void;
  onSelectThread: (threadId: string) => void;
  onDeleteThread: (thread: ThreadSummary) => void;
  onCollapse: () => void;
  onLogout: () => void;
}

export function LeftSidebar({
  workspaces,
  activeWorkspace,
  threads,
  activeThreadId,
  liveRunsByThread,
  userName,
  userEmail,
  userInitial,
  onSelectWorkspace,
  onOpenNewWorkspace,
  onRequestDeleteWorkspace,
  onNewChat,
  onSelectThread,
  onDeleteThread,
  onCollapse,
  onLogout,
}: LeftSidebarProps) {
  const { theme, toggleTheme } = useTheme();
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(e.target as Node)
      ) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  const filteredThreads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return threads;
    return threads.filter((t) => t.title.toLowerCase().includes(q));
  }, [threads, searchQuery]);

  const grouped = useMemo(
    () => groupThreadsByTime(filteredThreads),
    [filteredThreads]
  );

  return (
    <aside className="flex h-full w-[260px] shrink-0 flex-col border-r border-border-hairline bg-surface-sidebar dark:border-dark-border-hairline dark:bg-dark-surface-sidebar">
      {/* Top Row: Workspace Switcher + New Workspace + Collapse */}
      <div className="flex h-[52px] shrink-0 items-center gap-1.5 border-b border-border-hairline px-3 dark:border-dark-border-hairline">
        <div ref={dropdownRef} className="relative flex-1 min-w-0">
          <button
            type="button"
            onClick={() => setDropdownOpen((v) => !v)}
            data-testid="workspace-switcher"
            className="flex w-full items-center gap-2 rounded-DEFAULT px-2 py-1.5 text-left hover:bg-surface-pill-active transition-colors duration-state-change dark:hover:bg-dark-surface-code"
          >
            <span className="material-symbols-outlined text-[18px] text-terracotta shrink-0">
              folder
            </span>
            <span className="flex-1 truncate font-mono text-mono-sm font-medium text-on-surface dark:text-dark-on-surface">
              {activeWorkspace?.slug ?? "No workspace"}
            </span>
            <span className="material-symbols-outlined text-[16px] text-text-muted dark:text-dark-text-muted shrink-0">
              unfold_more
            </span>
          </button>

          {dropdownOpen && (
            <div className="absolute left-0 top-[calc(100%+6px)] z-40 w-[236px] rounded-md border border-border-hairline bg-surface p-1.5 shadow-lg dark:border-dark-border-hairline dark:bg-dark-surface-elevated">
              <div className="px-2 py-1 text-label-xs uppercase tracking-wider text-text-subtle dark:text-dark-text-muted">
                Workspaces ({workspaces.length})
              </div>
              <div className="max-h-56 overflow-y-auto space-y-0.5 my-1">
                {workspaces.length === 0 ? (
                  <p className="px-2 py-2 text-label-sm text-text-muted dark:text-dark-text-muted">
                    No workspaces yet.
                  </p>
                ) : (
                  workspaces.map((ws) => {
                    const isSelected = activeWorkspace?.slug === ws.slug;
                    return (
                      <div
                        key={ws.id}
                        className={`group flex items-center gap-1.5 rounded-sm px-2 py-1.5 transition-colors duration-state-change ${
                          isSelected
                            ? "bg-surface-pill-active dark:bg-dark-surface-code"
                            : "hover:bg-surface-sidebar dark:hover:bg-dark-surface"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            onSelectWorkspace(ws.slug);
                            setDropdownOpen(false);
                          }}
                          className="flex flex-1 min-w-0 items-center gap-2 text-left"
                        >
                          <span className="material-symbols-outlined text-[15px] text-terracotta shrink-0">
                            {isSelected ? "check" : "folder_open"}
                          </span>
                          <span className="flex-1 truncate font-mono text-mono-xs font-medium text-on-surface dark:text-dark-on-surface">
                            {ws.slug}
                          </span>
                          <span className="text-[11px] tabular-nums text-text-subtle dark:text-dark-text-muted">
                            {ws._count.threads}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDropdownOpen(false);
                            onRequestDeleteWorkspace(ws);
                          }}
                          title={`Delete ${ws.slug}`}
                          aria-label={`Delete workspace ${ws.slug}`}
                          className="opacity-0 group-hover:opacity-100 rounded-sm p-0.5 text-text-subtle hover:text-error transition-all duration-state-change"
                        >
                          <span className="material-symbols-outlined text-[15px]">
                            delete_outline
                          </span>
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setDropdownOpen(false);
                  onOpenNewWorkspace();
                }}
                className="flex w-full items-center gap-2 border-t border-border-hairline px-2 pt-2 pb-1 text-label-sm font-medium text-terracotta hover:text-terracotta-hover dark:border-dark-border-hairline"
              >
                <span className="material-symbols-outlined text-[16px]">
                  add
                </span>
                <span>Create workspace</span>
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onOpenNewWorkspace}
          data-testid="new-workspace-btn"
          title="New Workspace"
          aria-label="Create new workspace"
          className="inline-flex h-7 w-7 items-center justify-center rounded-sm text-text-muted hover:bg-surface-pill-active hover:text-on-surface transition-colors duration-state-change dark:text-dark-text-muted dark:hover:bg-dark-surface-code dark:hover:text-dark-on-surface"
        >
          <span className="material-symbols-outlined text-[18px]">add</span>
        </button>

        <button
          type="button"
          onClick={onCollapse}
          title="Collapse sidebar"
          aria-label="Collapse sidebar"
          className="inline-flex h-7 w-7 items-center justify-center rounded-sm text-text-muted hover:bg-surface-pill-active hover:text-on-surface transition-colors duration-state-change dark:text-dark-text-muted dark:hover:bg-dark-surface-code dark:hover:text-dark-on-surface"
        >
          <span className="material-symbols-outlined text-[18px]">
            dock_to_right
          </span>
        </button>
      </div>

      {/* Actions: + New Chat & Search */}
      <div className="shrink-0 space-y-2 p-3">
        <button
          type="button"
          onClick={onNewChat}
          disabled={!activeWorkspace}
          data-testid="new-chat-btn"
          className="flex w-full items-center justify-between rounded-DEFAULT border border-border-hairline bg-surface px-3 py-2 text-label-sm font-medium text-on-surface shadow-[0_1px_2px_rgba(28,27,25,0.03)] hover:bg-surface-pill-active/70 disabled:opacity-50 disabled:cursor-not-allowed transition-colors duration-state-change dark:border-dark-border-hairline dark:bg-dark-surface-elevated dark:text-dark-on-surface dark:hover:bg-dark-surface-code"
        >
          <span className="flex items-center gap-2">
            <span className="material-symbols-outlined text-[17px] text-terracotta">
              add
            </span>
            <span>New Chat</span>
          </span>
          <kbd className="rounded-sm bg-surface-code px-1.5 py-0.5 font-mono text-[10.5px] text-text-muted dark:bg-dark-surface-code dark:text-dark-text-muted">
            Ctrl K
          </kbd>
        </button>

        <div className="relative">
          <span className="material-symbols-outlined pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[16px] text-text-subtle dark:text-dark-text-muted">
            search
          </span>
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search chats..."
            className="w-full rounded-DEFAULT border border-border-hairline bg-surface/80 py-1.5 pl-8 pr-3 text-body-sm text-on-surface placeholder:text-text-subtle focus:border-terracotta/50 focus:outline-none dark:border-dark-border-hairline dark:bg-dark-surface dark:text-dark-on-surface dark:placeholder:text-dark-text-muted"
          />
        </div>
      </div>

      {/* Time-Grouped Chat List */}
      <nav
        aria-label="Chat history"
        className="flex-1 overflow-y-auto px-2 pb-3 space-y-4"
      >
        {!activeWorkspace ? (
          <div className="px-3 py-6 text-center text-body-sm text-text-muted dark:text-dark-text-muted">
            Create a workspace to start chatting.
          </div>
        ) : grouped.length === 0 ? (
          <div className="px-3 py-6 text-center text-body-sm text-text-muted dark:text-dark-text-muted">
            {searchQuery.trim()
              ? "No matching chats."
              : "No chats yet. Click + New Chat to begin."}
          </div>
        ) : (
          grouped.map((group) => (
            <div key={group.label}>
              <div className="px-2.5 pb-1.5 text-label-xs font-medium text-text-subtle dark:text-dark-text-muted">
                {group.label}
              </div>
              <div className="space-y-0.5">
                {group.threads.map((thread) => {
                  const isActive = thread.id === activeThreadId;
                  const isRunning = liveRunsByThread.has(thread.id);

                  return (
                    <div
                      key={thread.id}
                      data-testid={`thread-item-${thread.id}`}
                      className={`group flex items-center gap-1.5 rounded-DEFAULT px-2.5 py-2 transition-colors duration-state-change ${
                        isActive
                          ? "bg-surface-pill-active text-on-surface dark:bg-dark-surface-code dark:text-dark-on-surface"
                          : "text-text-muted hover:bg-surface-pill-active/60 hover:text-on-surface dark:text-dark-text-muted dark:hover:bg-dark-surface-elevated dark:hover:text-dark-on-surface"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onSelectThread(thread.id)}
                        className="flex flex-1 min-w-0 items-center gap-2 text-left"
                      >
                        {isRunning && (
                          <span
                            className="h-2 w-2 shrink-0 rounded-full bg-terracotta animate-pulse"
                            title="Agent running"
                          />
                        )}
                        <span className="truncate text-body-sm font-medium">
                          {thread.title}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteThread(thread);
                        }}
                        data-testid={`delete-thread-${thread.id}`}
                        title="Delete chat"
                        aria-label={`Delete chat ${thread.title}`}
                        className="opacity-0 group-hover:opacity-100 focus:opacity-100 rounded-sm p-0.5 text-text-subtle hover:text-error transition-all duration-state-change"
                      >
                        <span className="material-symbols-outlined text-[16px]">
                          delete_outline
                        </span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </nav>

      {/* Bottom User Footer: Profile + Theme Toggle + Logout */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border-hairline px-3 py-3 dark:border-dark-border-hairline">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-terracotta/35 bg-terracotta-tint text-label-sm font-semibold text-terracotta dark:bg-dark-terracotta-tint dark:border-terracotta/40">
            {userInitial}
          </div>
          <div className="min-w-0">
            <div className="truncate text-label-sm font-medium text-on-surface dark:text-dark-on-surface">
              {userName}
            </div>
            {userEmail && (
              <div className="truncate text-[11px] text-text-muted dark:text-dark-text-muted">
                {userEmail}
              </div>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={toggleTheme}
            data-testid="sidebar-theme-toggle"
            title={theme === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode"}
            aria-label="Toggle theme"
            className="inline-flex h-8 w-8 items-center justify-center rounded-DEFAULT text-text-muted hover:bg-surface-pill-active hover:text-on-surface transition-colors duration-state-change dark:text-dark-text-muted dark:hover:bg-dark-surface-code dark:hover:text-dark-on-surface"
          >
            <span className="material-symbols-outlined text-[18px]">
              {theme === "dark" ? "light_mode" : "dark_mode"}
            </span>
          </button>

          <button
            type="button"
            onClick={onLogout}
            data-testid="logout-btn"
            title="Log out"
            aria-label="Log out"
            className="inline-flex h-8 w-8 items-center justify-center rounded-DEFAULT text-text-muted hover:bg-error-bg hover:text-error transition-colors duration-state-change dark:text-dark-text-muted dark:hover:bg-[#2E1A1A] dark:hover:text-[#FCA5A5]"
          >
            <span className="material-symbols-outlined text-[18px]">
              logout
            </span>
          </button>
        </div>
      </div>
    </aside>
  );
}
