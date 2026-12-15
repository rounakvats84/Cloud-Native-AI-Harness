import { z } from "zod";
import { JobCancelledError } from "../events";
import type { Sandbox } from "../sandbox";

const listFilesArgsSchema = z.object({
  path: z.string().optional(),
});

const readFileArgsSchema = z.object({
  path: z.string().min(1),
});

const writeFileArgsSchema = z.object({
  path: z.string().min(1),
  content: z.string(),
});

const editFileArgsSchema = z.object({
  path: z.string().min(1),
  old_text: z.string().min(1),
  new_text: z.string(),
});

const deleteFileArgsSchema = z.object({
  path: z.string().min(1),
});

const runCommandArgsSchema = z.object({
  command: z.string().min(1),
  timeout_ms: z.number().int().positive().optional(),
});

export async function executeTool(
  toolName: string,
  rawArgsJson: string,
  sandbox: Sandbox,
  signal?: AbortSignal
): Promise<string> {
  if (signal?.aborted) {
    throw new JobCancelledError();
  }

  let parsedJson: unknown;
  try {
    parsedJson = rawArgsJson.trim() ? JSON.parse(rawArgsJson) : {};
  } catch {
    return `Error: Tool arguments were not valid JSON: ${rawArgsJson}`;
  }

  try {
    switch (toolName) {
      case "list_files": {
        const parsed = listFilesArgsSchema.safeParse(parsedJson);
        if (!parsed.success) {
          return `Error: Invalid arguments for list_files: ${parsed.error.issues
            .map((i) => i.message)
            .join("; ")}`;
        }
        const files = await sandbox.listFiles(parsed.data.path);
        return files.length === 0
          ? "(workspace is empty)"
          : files.join("\n");
      }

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

      case "edit_file": {
        const parsed = editFileArgsSchema.safeParse(parsedJson);
        if (!parsed.success) {
          return `Error: Invalid arguments for edit_file: ${parsed.error.issues
            .map((i) => i.message)
            .join("; ")}`;
        }
        await sandbox.editFile(
          parsed.data.path,
          parsed.data.old_text,
          parsed.data.new_text
        );
        return `Success: Updated "${parsed.data.path}".`;
      }

      case "delete_file": {
        const parsed = deleteFileArgsSchema.safeParse(parsedJson);
        if (!parsed.success) {
          return `Error: Invalid arguments for delete_file: ${parsed.error.issues
            .map((i) => i.message)
            .join("; ")}`;
        }
        await sandbox.deleteFile(parsed.data.path);
        return `Success: Deleted "${parsed.data.path}".`;
      }

      case "run_command": {
        const parsed = runCommandArgsSchema.safeParse(parsedJson);
        if (!parsed.success) {
          return `Error: Invalid arguments for run_command: ${parsed.error.issues
            .map((i) => i.message)
            .join("; ")}`;
        }
        const res = await sandbox.runCommand(parsed.data.command, {
          timeoutMs: parsed.data.timeout_ms,
          signal,
        });
        return JSON.stringify(res, null, 2);
      }

      default:
        return `Error: Unknown tool "${toolName}".`;
    }
  } catch (err: unknown) {
    // Always propagate cancellation immediately instead of feeding it back to the LLM
    if (err instanceof JobCancelledError || signal?.aborted) {
      throw new JobCancelledError();
    }
    const message = err instanceof Error ? err.message : String(err);
    return `Error executing ${toolName}: ${message}`;
  }
}
