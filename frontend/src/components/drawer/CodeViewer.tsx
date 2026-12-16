import { css } from "@codemirror/lang-css";
import { html } from "@codemirror/lang-html";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import CodeMirror from "@uiw/react-codemirror";
import { useMemo, useState } from "react";
import { useTheme } from "../../context/ThemeContext";

interface CodeViewerProps {
  filePath: string | null;
  content: string;
}

function getLanguageExtension(filePath: string | null): Extension[] {
  if (!filePath) return [];
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".ts") || lower.endsWith(".tsx")) {
    return [javascript({ typescript: true, jsx: lower.endsWith(".tsx") })];
  }
  if (
    lower.endsWith(".js") ||
    lower.endsWith(".mjs") ||
    lower.endsWith(".cjs") ||
    lower.endsWith(".jsx")
  ) {
    return [javascript({ jsx: lower.endsWith(".jsx") })];
  }
  if (lower.endsWith(".json")) {
    return [json()];
  }
  if (lower.endsWith(".html") || lower.endsWith(".htm") || lower.endsWith(".svg")) {
    return [html()];
  }
  if (lower.endsWith(".css")) {
    return [css()];
  }
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) {
    return [markdown()];
  }
  if (lower.endsWith(".py")) {
    return [python()];
  }
  return [];
}

const lightEditorTheme = EditorView.theme(
  {
    "&": {
      backgroundColor: "#FFFFFF",
      color: "#1C1B19",
      fontSize: "12.5px",
      fontFamily: "'JetBrains Mono', ui-monospace, monospace",
    },
    ".cm-content": {
      padding: "10px 0",
    },
    ".cm-gutters": {
      backgroundColor: "#F8F7F4",
      color: "#9E9B95",
      borderRight: "1px solid #E6E3DC",
    },
    ".cm-lineNumbers .cm-gutterElement": {
      padding: "0 10px 0 8px",
      minWidth: "36px",
    },
    ".cm-scroller": {
      fontFamily: "'JetBrains Mono', ui-monospace, monospace",
    },
  },
  { dark: false }
);

const darkEditorTheme = EditorView.theme(
  {
    "&": {
      backgroundColor: "#201F1D",
      color: "#F2EFE9",
      fontSize: "12.5px",
      fontFamily: "'JetBrains Mono', ui-monospace, monospace",
    },
    ".cm-content": {
      padding: "10px 0",
    },
    ".cm-gutters": {
      backgroundColor: "#181816",
      color: "#6E6B65",
      borderRight: "1px solid #353430",
    },
    ".cm-lineNumbers .cm-gutterElement": {
      padding: "0 10px 0 8px",
      minWidth: "36px",
    },
    ".cm-scroller": {
      fontFamily: "'JetBrains Mono', ui-monospace, monospace",
    },
  },
  { dark: true }
);

const lightHighlight = syntaxHighlighting(
  HighlightStyle.define([
    { tag: tags.keyword, color: "#B84722" },
    { tag: [tags.string, tags.special(tags.string)], color: "#1C7E53" },
    { tag: [tags.number, tags.bool, tags.null], color: "#9A5B13" },
    { tag: tags.comment, color: "#9E9B95", fontStyle: "italic" },
    { tag: [tags.function(tags.variableName), tags.labelName], color: "#1F5673" },
    { tag: [tags.propertyName, tags.attributeName], color: "#6E4B2A" },
    { tag: tags.typeName, color: "#7C4D8B" },
  ])
);

const darkHighlight = syntaxHighlighting(
  HighlightStyle.define([
    { tag: tags.keyword, color: "#E58765" },
    { tag: [tags.string, tags.special(tags.string)], color: "#6EE7B7" },
    { tag: [tags.number, tags.bool, tags.null], color: "#F6C177" },
    { tag: tags.comment, color: "#7D7A72", fontStyle: "italic" },
    { tag: [tags.function(tags.variableName), tags.labelName], color: "#9CCFD8" },
    { tag: [tags.propertyName, tags.attributeName], color: "#E6C79C" },
    { tag: tags.typeName, color: "#C4A7E7" },
  ])
);

export function CodeViewer({ filePath, content }: CodeViewerProps) {
  const { theme } = useTheme();
  const [copied, setCopied] = useState(false);

  const extensions = useMemo(() => {
    const langExts = getLanguageExtension(filePath);
    const themeExts =
      theme === "dark"
        ? [darkEditorTheme, darkHighlight]
        : [lightEditorTheme, lightHighlight];
    return [...themeExts, ...langExts, EditorView.lineWrapping];
  }, [filePath, theme]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  if (!filePath) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center px-4 text-center">
        <span className="material-symbols-outlined mb-2 text-[22px] text-text-subtle dark:text-dark-text-muted">
          code
        </span>
        <p className="text-body-sm text-text-muted dark:text-dark-text-muted">
          Select a file to inspect its contents
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-1 min-h-0 flex-col" data-testid="code-viewer">
      {/* File Path Bar + Copy */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border-hairline bg-surface-sidebar/80 px-3 py-2 dark:border-dark-border-hairline dark:bg-dark-surface-sidebar">
        <span
          className="truncate font-mono text-mono-xs font-medium text-on-surface dark:text-dark-on-surface"
          title={filePath}
        >
          {filePath}
        </span>

        <button
          type="button"
          onClick={handleCopy}
          data-testid="copy-code-btn"
          className="inline-flex shrink-0 items-center gap-1 rounded-sm border border-border-hairline bg-surface px-2 py-1 text-label-xs text-text-muted hover:text-on-surface hover:bg-surface-pill-active transition-colors duration-state-change dark:border-dark-border-hairline dark:bg-dark-surface-elevated dark:text-dark-text-muted dark:hover:text-dark-on-surface"
        >
          <span className="material-symbols-outlined text-[14px]">
            {copied ? "check" : "content_copy"}
          </span>
          <span>{copied ? "Copied" : "Copy"}</span>
        </button>
      </div>

      {/* Read-Only CodeMirror 6 Editor */}
      <div className="flex-1 min-h-0 overflow-auto">
        <CodeMirror
          value={content}
          editable={false}
          readOnly={true}
          theme="none"
          extensions={extensions}
          basicSetup={{
            lineNumbers: true,
            foldGutter: true,
            highlightActiveLine: false,
            highlightActiveLineGutter: false,
            dropCursor: false,
            allowMultipleSelections: false,
          }}
        />
      </div>
    </div>
  );
}
