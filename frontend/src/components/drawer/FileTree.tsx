import { useEffect, useState } from "react";
import type { FileTreeNode } from "../../lib/fileTree";

interface FileTreeProps {
  nodes: FileTreeNode[];
  selectedPath: string | null;
  modifiedPaths: Set<string>;
  onSelectFile: (path: string) => void;
}

function collectFolderPaths(nodes: FileTreeNode[], acc = new Set<string>()): Set<string> {
  for (const node of nodes) {
    if (node.type === "folder") {
      acc.add(node.path);
      if (node.children) {
        collectFolderPaths(node.children, acc);
      }
    }
  }
  return acc;
}

export function FileTree({
  nodes,
  selectedPath,
  modifiedPaths,
  onSelectFile,
}: FileTreeProps) {
  const [expanded, setExpanded] = useState<Set<string>>(() =>
    collectFolderPaths(nodes)
  );

  // Auto-expand newly created folders when files refresh
  useEffect(() => {
    const allFolders = collectFolderPaths(nodes);
    setExpanded((prev) => {
      const next = new Set(prev);
      for (const folderPath of allFolders) {
        next.add(folderPath);
      }
      return next;
    });
  }, [nodes]);

  const toggleFolder = (folderPath: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(folderPath)) {
        next.delete(folderPath);
      } else {
        next.add(folderPath);
      }
      return next;
    });
  };

  if (nodes.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center px-4 py-8 text-center">
        <span className="material-symbols-outlined mb-2 text-[24px] text-text-subtle dark:text-dark-text-muted">
          folder_open
        </span>
        <p className="text-body-sm text-text-muted dark:text-dark-text-muted">
          No files yet — send a prompt to start building
        </p>
      </div>
    );
  }

  const renderNodes = (items: FileTreeNode[], depth: number) =>
    items.map((node) => {
      if (node.type === "folder") {
        const isOpen = expanded.has(node.path);
        return (
          <div key={node.path}>
            <button
              type="button"
              onClick={() => toggleFolder(node.path)}
              style={{ paddingLeft: `${depth * 14 + 10}px` }}
              className="flex w-full items-center gap-1.5 rounded-sm py-1.5 pr-2 text-left text-mono-xs font-mono text-text-muted hover:bg-surface-pill-active/60 hover:text-on-surface transition-colors duration-state-change dark:text-dark-text-muted dark:hover:bg-dark-surface-elevated dark:hover:text-dark-on-surface"
            >
              <span className="material-symbols-outlined text-[15px] shrink-0">
                {isOpen ? "expand_more" : "chevron_right"}
              </span>
              <span className="material-symbols-outlined text-[15px] text-terracotta/85 shrink-0">
                {isOpen ? "folder_open" : "folder"}
              </span>
              <span className="truncate font-medium">{node.name}</span>
            </button>
            {isOpen && node.children && renderNodes(node.children, depth + 1)}
          </div>
        );
      }

      const isSelected = node.path === selectedPath;
      const isModified = modifiedPaths.has(node.path);

      return (
        <button
          key={node.path}
          type="button"
          onClick={() => onSelectFile(node.path)}
          data-testid={`file-tree-item-${node.path}`}
          style={{ paddingLeft: `${depth * 14 + 26}px` }}
          className={`flex w-full items-center justify-between gap-2 rounded-sm py-1.5 pr-2.5 text-left font-mono text-mono-xs transition-colors duration-state-change ${
            isSelected
              ? "bg-surface-pill-active text-on-surface font-medium dark:bg-dark-surface-code dark:text-dark-on-surface"
              : "text-text-muted hover:bg-surface-pill-active/50 hover:text-on-surface dark:text-dark-text-muted dark:hover:bg-dark-surface-elevated dark:hover:text-dark-on-surface"
          }`}
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="material-symbols-outlined text-[14px] shrink-0 opacity-75">
              description
            </span>
            <span className="truncate">{node.name}</span>
          </span>

          {isModified && (
            <span
              title="Created or modified in latest run"
              className="shrink-0 rounded px-1 py-0.2 text-[10px] font-semibold bg-terracotta-tint text-terracotta dark:bg-dark-terracotta-tint"
            >
              M
            </span>
          )}
        </button>
      );
    });

  return <div className="py-2 px-1.5 space-y-0.5">{renderNodes(nodes, 0)}</div>;
}
