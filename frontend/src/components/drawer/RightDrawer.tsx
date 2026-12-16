import { useMemo, useState } from "react";
import { buildFileTree } from "../../lib/fileTree";
import type { WorkspaceJobLog } from "../../types/api";
import { CodeViewer } from "./CodeViewer";
import { FileTree } from "./FileTree";
import { JobLogsPanel } from "./JobLogsPanel";

interface RightDrawerProps {
  workspaceSlug: string | null;
  files: Record<string, string>;
  selectedFilePath: string | null;
  modifiedPaths: Set<string>;
  jobs: WorkspaceJobLog[];
  jobsLoading: boolean;
  downloading: boolean;
  onSelectFile: (path: string) => void;
  onDownloadArchive: () => void;
  onClose: () => void;
}

export function RightDrawer({
  workspaceSlug,
  files,
  selectedFilePath,
  modifiedPaths,
  jobs,
  jobsLoading,
  downloading,
  onSelectFile,
  onDownloadArchive,
  onClose,
}: RightDrawerProps) {
  const [activeTab, setActiveTab] = useState<"files" | "jobs">("files");

  const treeNodes = useMemo(() => buildFileTree(files), [files]);
  const hasFiles = Object.keys(files).length > 0;
  const selectedContent =
    selectedFilePath && selectedFilePath in files
      ? files[selectedFilePath]
      : "";

  return (
    <aside
      data-testid="right-drawer"
      className="flex h-full w-[340px] shrink-0 flex-col border-l border-border-hairline bg-surface-sidebar dark:border-dark-border-hairline dark:bg-dark-surface-sidebar"
    >
      {/* Sticky 52px Header: Segmented Tabs + Download + Close */}
      <div className="flex h-[52px] shrink-0 items-center justify-between gap-2 border-b border-border-hairline px-3 dark:border-dark-border-hairline">
        <div className="inline-flex rounded-DEFAULT bg-surface-code p-0.5 dark:bg-dark-surface-code">
          <button
            type="button"
            onClick={() => setActiveTab("files")}
            data-testid="drawer-tab-files"
            className={`rounded-sm px-2.5 py-1 text-label-sm font-medium transition-colors duration-state-change ${
              activeTab === "files"
                ? "bg-surface text-on-surface shadow-sm dark:bg-dark-surface-elevated dark:text-dark-on-surface"
                : "text-text-muted hover:text-on-surface dark:text-dark-text-muted dark:hover:text-dark-on-surface"
            }`}
          >
            Files
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("jobs")}
            data-testid="drawer-tab-jobs"
            className={`rounded-sm px-2.5 py-1 text-label-sm font-medium transition-colors duration-state-change ${
              activeTab === "jobs"
                ? "bg-surface text-on-surface shadow-sm dark:bg-dark-surface-elevated dark:text-dark-on-surface"
                : "text-text-muted hover:text-on-surface dark:text-dark-text-muted dark:hover:text-dark-on-surface"
            }`}
          >
            Job Logs
          </button>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onDownloadArchive}
            disabled={!workspaceSlug || !hasFiles || downloading}
            data-testid="download-archive-btn"
            title={
              hasFiles
                ? `Download ${workspaceSlug}.tar.gz`
                : "No files to download yet"
            }
            aria-label="Download workspace archive"
            className="inline-flex h-8 w-8 items-center justify-center rounded-DEFAULT text-text-muted hover:bg-surface-pill-active hover:text-on-surface disabled:opacity-40 disabled:cursor-not-allowed transition-colors duration-state-change dark:text-dark-text-muted dark:hover:bg-dark-surface-code dark:hover:text-dark-on-surface"
          >
            <span className="material-symbols-outlined text-[18px]">
              {downloading ? "hourglass_top" : "download"}
            </span>
          </button>

          <button
            type="button"
            onClick={onClose}
            title="Close drawer"
            aria-label="Close workspace drawer"
            className="inline-flex h-8 w-8 items-center justify-center rounded-DEFAULT text-text-muted hover:bg-surface-pill-active hover:text-on-surface transition-colors duration-state-change dark:text-dark-text-muted dark:hover:bg-dark-surface-code dark:hover:text-dark-on-surface"
          >
            <span className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </div>
      </div>

      {/* Tab Body */}
      {activeTab === "files" ? (
        <div className="flex flex-1 min-h-0 flex-col">
          {/* Upper Folder Tree (max ~38% height) */}
          <div className="max-h-[38%] shrink-0 overflow-y-auto border-b border-border-hairline dark:border-dark-border-hairline">
            <FileTree
              nodes={treeNodes}
              selectedPath={selectedFilePath}
              modifiedPaths={modifiedPaths}
              onSelectFile={onSelectFile}
            />
          </div>

          {/* Lower Read-Only CodeMirror 6 Viewer */}
          <CodeViewer filePath={selectedFilePath} content={selectedContent} />
        </div>
      ) : (
        <JobLogsPanel jobs={jobs} loading={jobsLoading} />
      )}
    </aside>
  );
}
