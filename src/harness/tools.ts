import OpenAI from "openai";
import { z } from "zod";
import { Sandbox } from "../sandbox/types";

export const AGENT_TOOLS: OpenAI.Chat.Completions.ChatCompletionTool[] = [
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
            description: "Relative path inside /workspace, e.g. 'config.json' or 'src/app.ts'",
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
        "Create or overwrite a file inside the /workspace sandbox directory. Parent directories are created automatically.",
      parameters: {
        type: "object",
        properties: {
          path: {
            type: "string",
            description: "Relative path inside /workspace, e.g. 'config.json' or 'src/app.ts'",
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
];

const readFileArgsSchema = z.object({
  path: z.string().min(1),
});

const writeFileArgsSchema = z.object({
  path: z.string().min(1),
  content: z.string(),
});

export async function executeTool(
  toolName: string,
  rawArgsJson: string,
  sandbox: Sandbox
): Promise<string> {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawArgsJson);
  } catch {
    return `Error: Tool arguments were not valid JSON: ${rawArgsJson}`;
  }

  try {
    switch (toolName) {
      case "read_file": {
        const parsed = readFileArgsSchema.safeParse(parsedJson);
        if (!parsed.success) {
          return `Error: Invalid arguments for read_file: ${parsed.error.issues
            .map((i) => i.message)
            .join("; ")}`;
        }
        return await sandbox.readFile(parsed.data.path);
      }

      case "write_file": {
        const parsed = writeFileArgsSchema.safeParse(parsedJson);
        if (!parsed.success) {
          return `Error: Invalid arguments for write_file: ${parsed.error.issues
            .map((i) => i.message)
            .join("; ")}`;
        }
        await sandbox.writeFile(parsed.data.path, parsed.data.content);
        return `Success: Wrote ${Buffer.byteLength(parsed.data.content, "utf8")} bytes to "${parsed.data.path}".`;
      }

      default:
        return `Error: Unknown tool "${toolName}".`;
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    // Return errors as strings so the LLM can observe and recover instead of crashing the loop
    return `Error executing ${toolName}: ${message}`;
  }
}