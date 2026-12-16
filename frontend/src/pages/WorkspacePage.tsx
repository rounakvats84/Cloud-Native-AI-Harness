import { useAuth, useClerk, useUser } from "@clerk/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Composer } from "../components/chat/Composer";
import { MessageFeed } from "../components/chat/MessageFeed";
import { TopHeader } from "../components/chat/TopHeader";
import { RightDrawer } from "../components/drawer/RightDrawer";
import { ConfirmModal } from "../components/sidebar/ConfirmModal";
import { LeftSidebar } from "../components/sidebar/LeftSidebar";
import { WorkspaceModal } from "../components/sidebar/WorkspaceModal";
import { useToast } from "../context/ToastContext";
import {
  ApiError,
  cancelJob,
  createThread,
  createWorkspace,
  deleteThread,
  deleteWorkspace,
  downloadWorkspaceArchive,
  getThreadMessages,
  getWorkspaceFiles,
  listThreads,
  listWorkspaceJobs,
  listWorkspaces,
  runThread,
} from "../lib/apiClient";
import { streamJobEvents } from "../lib/sseClient";
import type {
  JobStreamEvent,
  LiveRunState,
  ThreadMessage,
  ThreadSummary,
  WorkspaceJobLog,
  WorkspaceSummary,
} from "../types/api";

export function WorkspacePage() {
  const { workspaceSlug: urlWorkspaceSlug, threadId: urlThreadId } = useParams<{
    workspaceSlug?: string;
    threadId?: string;
  }>();
  const navigate = useNavigate();
  const { getToken } = useAuth();
  const { user } = useUser();
  const { signOut } = useClerk();
  const { showToast } = useToast();

  // Keep a stable ref to getToken so SSE callbacks never re-trigger effects
  const getTokenRef = useRef(getToken);
  getTokenRef.current = getToken;
  const stableGetToken = useCallback(() => getTokenRef.current(), []);

  // Layout UI state
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [newWorkspaceOpen, setNewWorkspaceOpen] = useState(false);
  const [workspaceToDelete, setWorkspaceToDelete] =
    useState<WorkspaceSummary | null>(null);
  const [deletingWorkspace, setDeletingWorkspace] = useState(false);

  // Domain state
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [workspacesLoaded, setWorkspacesLoaded] = useState(false);
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [messages, setMessages] = useState<ThreadMessage[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [files, setFiles] = useState<Record<string, string>>({});
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);
  const [modifiedPaths, setModifiedPaths] = useState<Set<string>>(new Set());
  const [jobs, setJobs] = useState<WorkspaceJobLog[]>([]);
  const [jobsLoading, setJobsLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);

  // Composer input
  const [promptInput, setPromptInput] = useState("");

  // Per-thread live SSE runs Map (preserves background streams when switching threads!)
  const [liveRunsByThread, setLiveRunsByThread] = useState<
    Map<string, LiveRunState>
  >(() => new Map());
  const liveRunsRef = useRef<Map<string, LiveRunState>>(new Map());
  liveRunsRef.current = liveRunsByThread;

  const activeWorkspace = useMemo(
    () => workspaces.find((w) => w.slug === urlWorkspaceSlug) ?? null,
    [workspaces, urlWorkspaceSlug]
  );

  const activeThread = useMemo(
    () => threads.find((t) => t.id === urlThreadId) ?? null,
    [threads, urlThreadId]
  );

  const activeLiveRun = urlThreadId
    ? liveRunsByThread.get(urlThreadId) ?? null
    : null;

  const activeWorkspaceRef = useRef<string | undefined>(urlWorkspaceSlug);
  activeWorkspaceRef.current = urlWorkspaceSlug;
  const activeThreadRef = useRef<string | undefined>(urlThreadId);
  activeThreadRef.current = urlThreadId;

  // Cleanup all active SSE fetch streams on unmount
  useEffect(() => {
    return () => {
      for (const run of liveRunsRef.current.values()) {
        run.abortController.abort();
      }
    };
  }, []);

  // Load workspaces on mount
  const refreshWorkspaces = useCallback(async () => {
    try {
      const list = await listWorkspaces(stableGetToken);
      setWorkspaces(list);
      setWorkspacesLoaded(true);
      return list;
    } catch (err: unknown) {
      setWorkspacesLoaded(true);
      showToast(
        err instanceof Error ? err.message : "Failed to load workspaces.",
        "error"
      );
      return [];
    }
  }, [stableGetToken, showToast]);

  useEffect(() => {
    void refreshWorkspaces().then((list) => {
      if (!urlWorkspaceSlug && list.length > 0) {
        navigate(`/workspaces/${encodeURIComponent(list[0].slug)}`, {
          replace: true,
        });
      }
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const refreshFiles = useCallback(
    async (slug: string, highlightFiles?: string[]) => {
      try {
        const res = await getWorkspaceFiles(stableGetToken, slug);
        if (activeWorkspaceRef.current !== slug) return;
        setFiles(res.files);
        const paths = Object.keys(res.files).sort();
        setSelectedFilePath((prev) => {
          if (prev && prev in res.files) return prev;
          return paths[0] ?? null;
        });
        if (highlightFiles) {
          setModifiedPaths(new Set(highlightFiles));
        }
      } catch (err: unknown) {
        if (err instanceof ApiError && err.status === 404) {
          setFiles({});
          setSelectedFilePath(null);
        }
      }
    },
    [stableGetToken]
  );

  const refreshJobs = useCallback(
    async (slug: string): Promise<WorkspaceJobLog[]> => {
      setJobsLoading(true);
      try {
        const list = await listWorkspaceJobs(stableGetToken, slug);
        if (activeWorkspaceRef.current === slug) {
          setJobs(list);
        }
        return list;
      } catch {
        return [];
      } finally {
        if (activeWorkspaceRef.current === slug) {
          setJobsLoading(false);
        }
      }
    },
    [stableGetToken]
  );

  const refreshThreads = useCallback(
    async (slug: string): Promise<ThreadSummary[]> => {
      try {
        const list = await listThreads(stableGetToken, slug);
        if (activeWorkspaceRef.current === slug) {
          setThreads(list);
        }
        return list;
      } catch {
        return [];
      }
    },
    [stableGetToken]
  );

  const refreshMessages = useCallback(
    async (slug: string, tid: string) => {
      setMessagesLoading(true);
      try {
        const res = await getThreadMessages(stableGetToken, slug, tid);
        if (
          activeWorkspaceRef.current === slug &&
          activeThreadRef.current === tid
        ) {
          setMessages(res.messages);
        }
      } catch (err: unknown) {
        if (err instanceof ApiError && err.status === 404) {
          navigate(`/workspaces/${encodeURIComponent(slug)}`, {
            replace: true,
          });
        }
      } finally {
        if (activeThreadRef.current === tid) {
          setMessagesLoading(false);
        }
      }
    },
    [stableGetToken, navigate]
  );

  // Helper: attach an authenticated SSE stream to a job for a specific thread
  const attachJobStream = useCallback(
    (params: {
      jobId: string;
      workspaceSlug: string;
      threadId: string;
      prompt: string;
      initialStatus: "queued" | "active";
      queuePosition?: number;
    }) => {
      const {
        jobId,
        workspaceSlug,
        threadId,
        prompt,
        initialStatus,
        queuePosition,
      } = params;

      // Avoid double-subscribing to the same thread's job
      const existing = liveRunsRef.current.get(threadId);
      if (existing && existing.jobId === jobId) {
        return;
      }
      if (existing) {
        existing.abortController.abort();
      }

      const abortController = new AbortController();
      const initialRun: LiveRunState = {
        jobId,
        workspaceSlug,
        threadId,
        prompt,
        status: initialStatus,
        queuePosition,
        currentIteration: 0,
        maxIterations: 20,
        steps: [],
        streamedAnswer: "",
        abortController,
      };

      setLiveRunsByThread((prev) => {
        const next = new Map(prev);
        next.set(threadId, initialRun);
        return next;
      });

      const updateRun = (updater: (curr: LiveRunState) => LiveRunState) => {
        setLiveRunsByThread((prev) => {
          const curr = prev.get(threadId);
          if (!curr || curr.jobId !== jobId) return prev;
          const next = new Map(prev);
          next.set(threadId, updater(curr));
          return next;
        });
      };

      const clearRun = () => {
        setLiveRunsByThread((prev) => {
          const curr = prev.get(threadId);
          if (!curr || curr.jobId !== jobId) return prev;
          const next = new Map(prev);
          next.delete(threadId);
          return next;
        });
      };

      let terminated = false;

      void streamJobEvents(
        jobId,
        stableGetToken,
        {
          onEvent: (event: JobStreamEvent) => {
            switch (event.type) {
              case "job_queued":
                updateRun((curr) => ({
                  ...curr,
                  status: curr.status === "cancelling" ? "cancelling" : "queued",
                  queuePosition: event.queuePosition ?? curr.queuePosition,
                }));
                break;

              case "job_started":
                updateRun((curr) => ({
                  ...curr,
                  status: curr.status === "cancelling" ? "cancelling" : "active",
                  queuePosition: 0,
                }));
                if (activeWorkspaceRef.current === workspaceSlug) {
                  void refreshJobs(workspaceSlug);
                }
                break;

              case "iteration_start":
                updateRun((curr) => ({
                  ...curr,
                  status: curr.status === "cancelling" ? "cancelling" : "active",
                  currentIteration: event.iteration,
                  maxIterations: event.maxIterations,
                  activeToolName: undefined,
                }));
                break;

              case "tool_start":
                updateRun((curr) => ({
                  ...curr,
                  activeToolName: event.toolName,
                  steps: [
                    ...curr.steps,
                    {
                      id: `${event.iteration}_${event.toolName}_${curr.steps.length}`,
                      iteration: event.iteration,
                      toolName: event.toolName,
                      arguments: event.arguments,
                      status: "running",
                    },
                  ],
                }));
                break;

              case "tool_end":
                updateRun((curr) => {
                  const steps = [...curr.steps];
                  for (let i = steps.length - 1; i >= 0; i -= 1) {
                    if (
                      steps[i].status === "running" &&
                      steps[i].toolName === event.toolName
                    ) {
                      steps[i] = {
                        ...steps[i],
                        status: "done",
                        resultPreview: event.resultPreview,
                        durationMs: event.durationMs,
                      };
                      break;
                    }
                  }
                  return {
                    ...curr,
                    activeToolName: undefined,
                    steps,
                  };
                });
                break;

              case "llm_token":
                updateRun((curr) => ({
                  ...curr,
                  streamedAnswer: curr.streamedAnswer + event.delta,
                }));
                break;

              case "job_completed":
                terminated = true;
                clearRun();
                if (activeWorkspaceRef.current === workspaceSlug) {
                  void refreshFiles(workspaceSlug, event.result?.files);
                  void refreshJobs(workspaceSlug);
                  void refreshThreads(workspaceSlug);
                  if (activeThreadRef.current === threadId) {
                    void refreshMessages(workspaceSlug, threadId);
                  }
                }
                break;

              case "job_failed":
                terminated = true;
                clearRun();
                showToast(event.error || "Agent job failed.", "error");
                if (activeWorkspaceRef.current === workspaceSlug) {
                  void refreshJobs(workspaceSlug);
                }
                break;

              case "job_cancelled":
                terminated = true;
                clearRun();
                showToast("Run cancelled.", "info");
                if (activeWorkspaceRef.current === workspaceSlug) {
                  void refreshJobs(workspaceSlug);
                  if (activeThreadRef.current === threadId) {
                    void refreshMessages(workspaceSlug, threadId);
                  }
                }
                break;
            }
          },
          onError: (err) => {
            if (!terminated) {
              clearRun();
              showToast(`Stream disconnected: ${err.message}`, "error");
            }
          },
          onClose: () => {
            if (!terminated) {
              clearRun();
              if (activeWorkspaceRef.current === workspaceSlug) {
                void refreshJobs(workspaceSlug);
                void refreshFiles(workspaceSlug);
                if (activeThreadRef.current === threadId) {
                  void refreshMessages(workspaceSlug, threadId);
                }
              }
            }
          },
        },
        abortController.signal
      );
    },
    [
      stableGetToken,
      refreshFiles,
      refreshJobs,
      refreshThreads,
      refreshMessages,
      showToast,
    ]
  );

  // When workspace changes in URL, load its threads, files, and jobs
  useEffect(() => {
    if (!urlWorkspaceSlug) {
      setThreads([]);
      setMessages([]);
      setFiles({});
      setSelectedFilePath(null);
      setModifiedPaths(new Set());
      setJobs([]);
      return;
    }

    setModifiedPaths(new Set());
    void refreshFiles(urlWorkspaceSlug);
    const jobsPromise = refreshJobs(urlWorkspaceSlug);
    void refreshThreads(urlWorkspaceSlug).then(async (threadList) => {
      if (activeWorkspaceRef.current !== urlWorkspaceSlug) return;

      // Auto-select most recent thread if none in URL
      if (!urlThreadId && threadList.length > 0) {
        navigate(
          `/workspaces/${encodeURIComponent(urlWorkspaceSlug)}/threads/${encodeURIComponent(threadList[0].id)}`,
          { replace: true }
        );
        return;
      }

      // Page-reload resilience: re-attach to any QUEUED/ACTIVE job on active thread
      const loadedJobs = await jobsPromise;
      if (urlThreadId) {
        const activeJob = loadedJobs.find(
          (j) =>
            j.threadId === urlThreadId &&
            (j.status === "QUEUED" || j.status === "ACTIVE")
        );
        if (activeJob && !liveRunsRef.current.has(urlThreadId)) {
          attachJobStream({
            jobId: activeJob.id,
            workspaceSlug: urlWorkspaceSlug,
            threadId: urlThreadId,
            prompt: activeJob.prompt,
            initialStatus: activeJob.status === "ACTIVE" ? "active" : "queued",
          });
        }
      }
    });
  }, [urlWorkspaceSlug]); // eslint-disable-line react-hooks/exhaustive-deps

  // When threadId changes in URL, load messages & re-attach if an active/queued job exists
  useEffect(() => {
    if (!urlWorkspaceSlug || !urlThreadId) {
      setMessages([]);
      return;
    }
    void refreshMessages(urlWorkspaceSlug, urlThreadId);

    const activeJob = jobs.find(
      (j) =>
        j.threadId === urlThreadId &&
        (j.status === "QUEUED" || j.status === "ACTIVE")
    );
    if (activeJob && !liveRunsRef.current.has(urlThreadId)) {
      attachJobStream({
        jobId: activeJob.id,
        workspaceSlug: urlWorkspaceSlug,
        threadId: urlThreadId,
        prompt: activeJob.prompt,
        initialStatus: activeJob.status === "ACTIVE" ? "active" : "queued",
      });
    }
  }, [urlWorkspaceSlug, urlThreadId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keyboard shortcut: Ctrl+K / Cmd+K creates a new chat
  const handleNewChat = useCallback(async () => {
    if (!activeWorkspace) return;
    try {
      const created = await createThread(
        stableGetToken,
        activeWorkspace.slug,
        "New Chat"
      );
      setThreads((prev) => [created, ...prev]);
      navigate(
        `/workspaces/${encodeURIComponent(activeWorkspace.slug)}/threads/${encodeURIComponent(created.id)}`
      );
    } catch (err: unknown) {
      showToast(
        err instanceof Error ? err.message : "Failed to create chat.",
        "error"
      );
    }
  }, [activeWorkspace, stableGetToken, navigate, showToast]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        void handleNewChat();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleNewChat]);

  const handleCreateWorkspace = async (input: {
    name: string;
    slug: string;
  }) => {
    const created = await createWorkspace(stableGetToken, input);
    setWorkspaces((prev) => [created, ...prev]);
    showToast(`Workspace "${created.slug}" created.`, "success");
    navigate(`/workspaces/${encodeURIComponent(created.slug)}`);
  };

  const handleConfirmDeleteWorkspace = async () => {
    if (!workspaceToDelete) return;
    setDeletingWorkspace(true);
    try {
      await deleteWorkspace(stableGetToken, workspaceToDelete.slug);
      const remaining = workspaces.filter(
        (w) => w.slug !== workspaceToDelete.slug
      );
      setWorkspaces(remaining);
      showToast(`Deleted workspace "${workspaceToDelete.slug}".`, "success");
      const deletedSlug = workspaceToDelete.slug;
      setWorkspaceToDelete(null);

      if (urlWorkspaceSlug === deletedSlug) {
        if (remaining.length > 0) {
          navigate(`/workspaces/${encodeURIComponent(remaining[0].slug)}`, {
            replace: true,
          });
        } else {
          navigate("/workspaces", { replace: true });
        }
      }
    } catch (err: unknown) {
      showToast(
        err instanceof Error ? err.message : "Failed to delete workspace.",
        "error"
      );
    } finally {
      setDeletingWorkspace(false);
    }
  };

  const handleDeleteThread = async (thread: ThreadSummary) => {
    if (!activeWorkspace) return;
    try {
      await deleteThread(stableGetToken, activeWorkspace.slug, thread.id);
      const remaining = threads.filter((t) => t.id !== thread.id);
      setThreads(remaining);
      showToast("Chat deleted.", "info");

      if (urlThreadId === thread.id) {
        if (remaining.length > 0) {
          navigate(
            `/workspaces/${encodeURIComponent(activeWorkspace.slug)}/threads/${encodeURIComponent(remaining[0].id)}`,
            { replace: true }
          );
        } else {
          navigate(`/workspaces/${encodeURIComponent(activeWorkspace.slug)}`, {
            replace: true,
          });
        }
      }
    } catch (err: unknown) {
      showToast(
        err instanceof Error ? err.message : "Failed to delete chat.",
        "error"
      );
    }
  };

  const handleSendPrompt = async (overridePrompt?: string) => {
    if (!activeWorkspace) return;
    const text = (overridePrompt ?? promptInput).trim();
    if (!text) return;

    try {
      let targetThreadId = urlThreadId;
      if (!targetThreadId) {
        const title = text.length > 48 ? `${text.slice(0, 48)}...` : text;
        const created = await createThread(
          stableGetToken,
          activeWorkspace.slug,
          title
        );
        setThreads((prev) => [created, ...prev]);
        targetThreadId = created.id;
        navigate(
          `/workspaces/${encodeURIComponent(activeWorkspace.slug)}/threads/${encodeURIComponent(created.id)}`,
          { replace: true }
        );
      }

      if (!overridePrompt) {
        setPromptInput("");
      }

      const accepted = await runThread(
        stableGetToken,
        activeWorkspace.slug,
        targetThreadId,
        text
      );

      attachJobStream({
        jobId: accepted.jobId,
        workspaceSlug: activeWorkspace.slug,
        threadId: targetThreadId,
        prompt: text,
        initialStatus: "queued",
        queuePosition: accepted.queuePosition,
      });

      void refreshJobs(activeWorkspace.slug);
    } catch (err: unknown) {
      if (err instanceof ApiError && err.status === 429) {
        showToast(
          err.retryAfterSeconds
            ? `Rate limit exceeded. Retry in ${err.retryAfterSeconds}s.`
            : err.message,
          "error"
        );
      } else {
        showToast(
          err instanceof Error ? err.message : "Failed to send prompt.",
          "error"
        );
      }
    }
  };

  const handleStopRun = async () => {
    if (!activeLiveRun) return;
    const { jobId, threadId } = activeLiveRun;

    setLiveRunsByThread((prev) => {
      const curr = prev.get(threadId);
      if (!curr || curr.jobId !== jobId) return prev;
      const next = new Map(prev);
      next.set(threadId, { ...curr, status: "cancelling" });
      return next;
    });

    try {
      const res = await cancelJob(stableGetToken, jobId);
      if (res.status === "cancelled") {
        // Immediate cancel (parked or queued)
        const curr = liveRunsRef.current.get(threadId);
        if (curr && curr.jobId === jobId) {
          curr.abortController.abort();
          setLiveRunsByThread((prev) => {
            const next = new Map(prev);
            next.delete(threadId);
            return next;
          });
        }
        if (activeWorkspace) {
          void refreshJobs(activeWorkspace.slug);
        }
        showToast("Run cancelled.", "info");
      }
    } catch (err: unknown) {
      showToast(
        err instanceof Error ? err.message : "Failed to cancel run.",
        "error"
      );
    }
  };

  const handleDownloadArchive = async () => {
    if (!activeWorkspace) return;
    setDownloading(true);
    try {
      const { blob, filename } = await downloadWorkspaceArchive(
        stableGetToken,
        activeWorkspace.slug
      );
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err: unknown) {
      showToast(
        err instanceof Error ? err.message : "Failed to download archive.",
        "error"
      );
    } finally {
      setDownloading(false);
    }
  };

  const handleLogout = async () => {
    for (const run of liveRunsRef.current.values()) {
      run.abortController.abort();
    }
    await signOut({ redirectUrl: "/sign-in" });
  };

  const userName =
    user?.fullName ||
    user?.firstName ||
    user?.primaryEmailAddress?.emailAddress?.split("@")[0] ||
    "Account";
  const userEmail = user?.primaryEmailAddress?.emailAddress || "";
  const userInitial = (userName.charAt(0) || "U").toUpperCase();

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-surface text-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Left Sidebar (260px, collapsible) */}
      {!sidebarCollapsed && (
        <LeftSidebar
          workspaces={workspaces}
          activeWorkspace={activeWorkspace}
          threads={threads}
          activeThreadId={urlThreadId ?? null}
          liveRunsByThread={liveRunsByThread}
          userName={userName}
          userEmail={userEmail}
          userInitial={userInitial}
          onSelectWorkspace={(slug) =>
            navigate(`/workspaces/${encodeURIComponent(slug)}`)
          }
          onOpenNewWorkspace={() => setNewWorkspaceOpen(true)}
          onRequestDeleteWorkspace={(ws) => setWorkspaceToDelete(ws)}
          onNewChat={() => void handleNewChat()}
          onSelectThread={(tid) => {
            if (!activeWorkspace) return;
            navigate(
              `/workspaces/${encodeURIComponent(activeWorkspace.slug)}/threads/${encodeURIComponent(tid)}`
            );
          }}
          onDeleteThread={(t) => void handleDeleteThread(t)}
          onCollapse={() => setSidebarCollapsed(true)}
          onLogout={() => void handleLogout()}
        />
      )}

      {/* Center Pane: Top Header + Scrollable Feed + Floating Composer */}
      <main className="flex flex-1 min-w-0 flex-col bg-surface dark:bg-dark-surface">
        <TopHeader
          sidebarCollapsed={sidebarCollapsed}
          onExpandSidebar={() => setSidebarCollapsed(false)}
          workspaceSlug={activeWorkspace?.slug ?? null}
          threadTitle={activeThread?.title ?? null}
          liveRun={activeLiveRun}
          drawerOpen={drawerOpen}
          fileCount={Object.keys(files).length}
          onToggleDrawer={() => setDrawerOpen((v) => !v)}
        />

        {workspacesLoaded && workspaces.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-lg border border-border-hairline bg-surface-sidebar text-terracotta dark:border-dark-border-hairline dark:bg-dark-surface-elevated">
              <span className="material-symbols-outlined text-[24px]">
                create_new_folder
              </span>
            </div>
            <h1 className="text-title-lg text-on-surface dark:text-dark-on-surface">
              Welcome to Harness
            </h1>
            <p className="mt-2 max-w-md text-body-sm text-text-muted dark:text-dark-text-muted">
              Create your first isolated cloud workspace to start coding with
              live sandbox execution and persistent Cloudflare R2 snapshots.
            </p>
            <button
              type="button"
              onClick={() => setNewWorkspaceOpen(true)}
              data-testid="empty-create-workspace-btn"
              className="mt-5 inline-flex items-center gap-2 rounded-DEFAULT bg-terracotta px-4 py-2.5 text-label-sm font-medium text-on-primary hover:bg-terracotta-hover transition-colors duration-state-change"
            >
              <span className="material-symbols-outlined text-[18px]">add</span>
              <span>Create Workspace</span>
            </button>
          </div>
        ) : (
          <>
            <MessageFeed
              messages={messages}
              liveRun={activeLiveRun}
              loading={messagesLoading}
              workspaceSlug={activeWorkspace?.slug ?? null}
              onQuickPrompt={(p) => void handleSendPrompt(p)}
            />

            <Composer
              value={promptInput}
              onChange={setPromptInput}
              onSend={() => void handleSendPrompt()}
              onStop={() => void handleStopRun()}
              disabled={!activeWorkspace}
              isRunning={Boolean(activeLiveRun)}
              isCancelling={activeLiveRun?.status === "cancelling"}
            />
          </>
        )}
      </main>

      {/* Right Pane: Collapsible 340px Workspace Explorer Drawer */}
      {drawerOpen && (
        <RightDrawer
          workspaceSlug={activeWorkspace?.slug ?? null}
          files={files}
          selectedFilePath={selectedFilePath}
          modifiedPaths={modifiedPaths}
          jobs={jobs}
          jobsLoading={jobsLoading}
          downloading={downloading}
          onSelectFile={setSelectedFilePath}
          onDownloadArchive={() => void handleDownloadArchive()}
          onClose={() => setDrawerOpen(false)}
        />
      )}

      {/* Modals */}
      <WorkspaceModal
        open={newWorkspaceOpen}
        onClose={() => setNewWorkspaceOpen(false)}
        onSubmit={handleCreateWorkspace}
      />

      <ConfirmModal
        open={Boolean(workspaceToDelete)}
        title={`Delete "${workspaceToDelete?.slug ?? ""}"?`}
        description="This permanently deletes the workspace, all chat threads, job logs, and its Cloudflare R2 archive."
        confirmLabel="Delete Workspace"
        loading={deletingWorkspace}
        onCancel={() => setWorkspaceToDelete(null)}
        onConfirm={() => void handleConfirmDeleteWorkspace()}
      />
    </div>
  );
}
