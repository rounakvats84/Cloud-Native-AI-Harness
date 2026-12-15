import OpenAI from "openai";

export const AGENT_TOOLS: OpenAI.Chat.Completions.ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "list_files",
      description:
        "List files inside /workspace or a relative subdirectory (up to depth 6, sorted alphabetically, capped at 500 entries).",
      parameters: {
        type: "object",
        properties: {
          path: {
            type: "string",
            description:
              "Optional relative directory path inside /workspace (omit or pass '.' for workspace root).",
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_file",
      description:
        "Read the UTF-8 text contents of a file inside the /workspace sandbox directory.",
      parameters: {
        type: "object",
        properties: {
          path: {
            type: "string",
            description:
              "Relative path inside /workspace, e.g. 'config.json' or 'src/app.ts'",
          },
        },
        required: ["path"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write_file",
      description:
        "Create or overwrite an entire file inside the /workspace sandbox directory. Parent directories are created automatically.",
      parameters: {
        type: "object",
        properties: {
          path: {
            type: "string",
            description:
              "Relative path inside /workspace, e.g. 'config.json' or 'src/app.ts'",
          },
          content: {
            type: "string",
            description: "Full UTF-8 text content to write to the file.",
          },
        },
        required: ["path", "content"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "edit_file",
      description:
        "Perform an exact search-and-replace edit on an existing file inside /workspace. Prefer this over write_file when modifying existing files. old_text must match uniquely.",
      parameters: {
        type: "object",
        properties: {
          path: {
            type: "string",
            description: "Relative path inside /workspace to edit.",
          },
          old_text: {
            type: "string",
            description:
              "Exact existing substring to replace (must occur exactly once in the file).",
          },
          new_text: {
            type: "string",
            description: "Replacement text.",
          },
        },
        required: ["path", "old_text", "new_text"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "delete_file",
      description:
        "Delete an existing file or directory inside /workspace.",
      parameters: {
        type: "object",
        properties: {
          path: {
            type: "string",
            description: "Relative path inside /workspace to delete.",
          },
        },
        required: ["path"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_command",
      description:
        "Run a shell command inside /workspace (Node.js 26 and `node --test` are installed; no internet access). Returns exitCode, stdout, stderr, timedOut, and truncated flags.",
      parameters: {
        type: "object",
        properties: {
          command: {
            type: "string",
            description:
              "Shell command to run inside /workspace, e.g. 'node --test test.js'.",
          },
          timeout_ms: {
            type: "number",
            description:
              "Optional command timeout in milliseconds (1000 to 30000, default 15000).",
          },
        },
        required: ["command"],
        additionalProperties: false,
      },
    },
  },
];
