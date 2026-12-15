import Docker from "dockerode";
import path from "path";
import { PassThrough } from "stream";
import { promisify } from "util";
import zlib from "zlib";
import { env } from "../config";
import { JobCancelledError } from "../events";
import type { CommandResult, RunCommandOptions, Sandbox } from "./_types";

export const WORKSPACE_ROOT = "/workspace";
const MAX_READ_BYTES = 512 * 1024; // 512 KB max per file read
const MAX_WRITE_BYTES = 1024 * 1024; // 1 MB max per file write
const MAX_ARCHIVE_BYTES = 50 * 1024 * 1024; // 50 MB max workspace archive
const MAX_LIST_ENTRIES = 500;
const MAX_CMD_STREAM_BYTES = 16 * 1024; // 16 KB cap per stdout / stderr
const MIN_CMD_TIMEOUT_MS = 1_000;
const MAX_CMD_TIMEOUT_MS = 30_000;
const EXEC_TIMEOUT_MS = 15_000; // 15s max per file op
const ARCHIVE_TIMEOUT_MS = 30_000; // 30s max for tar archive export/import
const WRITE_CHUNK_BYTES = 32 * 1024; // 32 KB raw (~43 KB base64, safely under ARG_MAX)
const TRUNCATION_NOTICE = "\n...[output truncated]";

const gunzipAsync = promisify(zlib.gunzip);

/**
 * Node.js 26 process-group runner executed inside the container:
 * - Spawns `sh -c <cmd>` in a detached process group (pgid = child.pid).
 * - On timeout, sends SIGTERM to the ENTIRE process group (-child.pid),
 *   escalating to SIGKILL after 1s so zero orphan child processes survive.
 * - Exits with canonical code 124 on timeout, or the child's exact exit code.
 */
const RUN_COMMAND_WRAPPER = `
const { spawn } = require("node:child_process");
const cmd = process.argv[1];
const timeoutMs = Number(process.argv[2]);
const child = spawn("sh", ["-c", cmd], { stdio: "inherit", detached: true });
let timedOut = false;
let forceExitTimer = null;
const timer = setTimeout(() => {
  timedOut = true;
  try { process.kill(-child.pid, "SIGTERM"); } catch {}
  setTimeout(() => {
    try { process.kill(-child.pid, "SIGKILL"); } catch {}
  }, 1000).unref();
  forceExitTimer = setTimeout(() => {
    process.exit(124);
  }, 2000);
  forceExitTimer.unref();
}, timeoutMs);
child.on("close", (code, sig) => {
  clearTimeout(timer);
  if (forceExitTimer) clearTimeout(forceExitTimer);
  process.exit(timedOut ? 124 : (code ?? (sig ? 128 : 1)));
});
child.on("error", (err) => {
  clearTimeout(timer);
  if (forceExitTimer) clearTimeout(forceExitTimer);
  process.stderr.write(String(err?.message || err) + "\\n");
  process.exit(1);
});
`.trim();

function resolveWorkspacePath(inputPath: string): string {
  if (!inputPath || inputPath.includes("\0")) {
    throw new Error("Invalid file path.");
  }

  const resolved = path.posix.resolve(WORKSPACE_ROOT, inputPath);

  if (resolved === WORKSPACE_ROOT || !resolved.startsWith(`${WORKSPACE_ROOT}/`)) {
    throw new Error(`Access denied: "${inputPath}" escapes ${WORKSPACE_ROOT}.`);
  }

  return resolved;
}

function resolveWorkspaceDir(subPath?: string): string {
  if (!subPath || subPath.trim() === "" || subPath.trim() === ".") {
    return WORKSPACE_ROOT;
  }
  if (subPath.includes("\0")) {
    throw new Error("Invalid directory path.");
  }

  const resolved = path.posix.resolve(WORKSPACE_ROOT, subPath.trim());
  if (resolved !== WORKSPACE_ROOT && !resolved.startsWith(`${WORKSPACE_ROOT}/`)) {
    throw new Error(`Access denied: "${subPath}" escapes ${WORKSPACE_ROOT}.`);
  }

  return resolved;
}

function countOccurrences(haystack: string, needle: string): number {
  let count = 0;
  let pos = 0;
  while (true) {
    const idx = haystack.indexOf(needle, pos);
    if (idx === -1) break;
    count += 1;
    pos = idx + needle.length;
  }
  return count;
}

export class DockerSandbox implements Sandbox {
  public readonly id: string;
  private destroyPromise: Promise<void> | null = null;

  constructor(
    private readonly docker: Docker,
    private readonly container: Docker.Container,
    private readonly onDestroy: () => Promise<void>
  ) {
    this.id = container.id.slice(0, 12);
  }

  private async execRaw(
    cmd: string[],
    maxStdoutBytes: number,
    timeoutMs: number
  ): Promise<{ stdout: Buffer; stderr: string; exitCode: number }> {
    const execInstance = await this.container.exec({
      Cmd: cmd,
      WorkingDir: WORKSPACE_ROOT,
      AttachStdout: true,
      AttachStderr: true,
      User: "1000:1000",
    });

    const stream = await execInstance.start({ Detach: false, Tty: false });

    const stdoutStream = new PassThrough();
    const stderrStream = new PassThrough();
    this.docker.modem.demuxStream(stream, stdoutStream, stderrStream);

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let totalStdoutBytes = 0;
    let truncated = false;

    stdoutStream.on("data", (chunk: Buffer) => {
      if (totalStdoutBytes + chunk.length <= maxStdoutBytes) {
        stdoutChunks.push(chunk);
        totalStdoutBytes += chunk.length;
      } else {
        truncated = true;
      }
    });

    stderrStream.on("data", (chunk: Buffer) => {
      if (stderrChunks.length < 32) {
        stderrChunks.push(chunk);
      }
    });

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        stream.destroy();
        reject(new Error(`Sandbox command timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      stream.on("end", () => {
        clearTimeout(timer);
        stdoutStream.end();
        stderrStream.end();
        resolve();
      });

      stream.on("error", (err: Error) => {
        clearTimeout(timer);
        stdoutStream.end();
        stderrStream.end();
        reject(err);
      });
    });

    const inspectData = await execInstance.inspect();
    const exitCode = inspectData.ExitCode ?? 1;

    if (truncated) {
      throw new Error(
        `Sandbox output exceeded maximum limit of ${maxStdoutBytes} bytes.`
      );
    }

    return {
      stdout: Buffer.concat(stdoutChunks),
      stderr: Buffer.concat(stderrChunks).toString("utf8").trim(),
      exitCode,
    };
  }

  private async exec(
    cmd: string[]
  ): Promise<{ stdout: string; stderr: string; exitCode: number }> {
    const result = await this.execRaw(cmd, MAX_READ_BYTES, EXEC_TIMEOUT_MS);
    return {
      stdout: result.stdout.toString("utf8"),
      stderr: result.stderr,
      exitCode: result.exitCode,
    };
  }

  async listFiles(subPath?: string): Promise<string[]> {
    const targetDir = resolveWorkspaceDir(subPath);
    const { stdout, stderr, exitCode } = await this.exec([
      "find",
      targetDir,
      "-maxdepth",
      "6",
      "-type",
      "f",
    ]);

    if (exitCode !== 0) {
      if (subPath && subPath.trim() !== "" && subPath.trim() !== ".") {
        throw new Error(stderr || `Directory "${subPath}" does not exist.`);
      }
      return [];
    }

    if (!stdout.trim()) {
      return [];
    }

    return stdout
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((fullPath) => path.posix.relative(WORKSPACE_ROOT, fullPath))
      .sort()
      .slice(0, MAX_LIST_ENTRIES);
  }

  async readFile(relativePath: string): Promise<string> {
    const safePath = resolveWorkspacePath(relativePath);
    const { stdout, stderr, exitCode } = await this.exec(["cat", safePath]);

    if (exitCode !== 0) {
      throw new Error(stderr || `Failed to read file "${relativePath}".`);
    }

    return stdout;
  }

  async writeFile(relativePath: string, content: string): Promise<void> {
    const safePath = resolveWorkspacePath(relativePath);
    const rawBuffer = Buffer.from(content, "utf8");

    if (rawBuffer.length > MAX_WRITE_BYTES) {
      throw new Error(
        `Write rejected: content (${rawBuffer.length} bytes) exceeds ${MAX_WRITE_BYTES} byte limit.`
      );
    }

    const initRes = await this.exec([
      "sh",
      "-c",
      'mkdir -p "$(dirname "$1")" && : > "$1"',
      "--",
      safePath,
    ]);

    if (initRes.exitCode !== 0) {
      throw new Error(
        initRes.stderr || `Failed to initialize file "${relativePath}".`
      );
    }

    for (let offset = 0; offset < rawBuffer.length; offset += WRITE_CHUNK_BYTES) {
      const chunkB64 = rawBuffer
        .subarray(offset, offset + WRITE_CHUNK_BYTES)
        .toString("base64");

      const writeRes = await this.exec([
        "sh",
        "-c",
        'printf "%s" "$2" | base64 -d >> "$1"',
        "--",
        safePath,
        chunkB64,
      ]);

      if (writeRes.exitCode !== 0) {
        throw new Error(
          writeRes.stderr || `Failed to write chunk to "${relativePath}".`
        );
      }
    }
  }

  async editFile(
    relativePath: string,
    oldText: string,
    newText: string
  ): Promise<void> {
    if (!oldText) {
      throw new Error("old_text must be a non-empty string.");
    }

    const current = await this.readFile(relativePath);
    const occurrences = countOccurrences(current, oldText);

    if (occurrences === 0) {
      throw new Error(
        `old_text was not found in "${relativePath}". Read the file first and provide an exact match.`
      );
    }

    if (occurrences > 1) {
      throw new Error(
        `old_text matched ${occurrences} times in "${relativePath}". Provide more surrounding context so the match is unique.`
      );
    }

    // Function replacer avoids JS special replacement patterns ($&, $1, etc.)
    const updated = current.replace(oldText, () => newText);
    await this.writeFile(relativePath, updated);
  }

  async deleteFile(relativePath: string): Promise<void> {
    const safePath = resolveWorkspacePath(relativePath);

    const existsRes = await this.exec([
      "sh",
      "-c",
      '[ -e "$1" ] || [ -L "$1" ]',
      "--",
      safePath,
    ]);

    if (existsRes.exitCode !== 0) {
      throw new Error(
        `Cannot delete "${relativePath}": file or directory does not exist.`
      );
    }

    const rmRes = await this.exec(["rm", "-rf", "--", safePath]);
    if (rmRes.exitCode !== 0) {
      throw new Error(rmRes.stderr || `Failed to delete "${relativePath}".`);
    }
  }

  async runCommand(
    command: string,
    options?: RunCommandOptions
  ): Promise<CommandResult> {
    const signal = options?.signal;
    if (signal?.aborted) {
      throw new JobCancelledError();
    }

    const requestedTimeout = options?.timeoutMs ?? env.COMMAND_TIMEOUT_MS;
    const timeoutMs = Math.max(
      MIN_CMD_TIMEOUT_MS,
      Math.min(MAX_CMD_TIMEOUT_MS, Math.floor(requestedTimeout))
    );

    const execInstance = await this.container.exec({
      Cmd: ["node", "-e", RUN_COMMAND_WRAPPER, command, String(timeoutMs)],
      WorkingDir: WORKSPACE_ROOT,
      AttachStdout: true,
      AttachStderr: true,
      User: "1000:1000",
    });

    const stream = await execInstance.start({ Detach: false, Tty: false });

    const stdoutStream = new PassThrough();
    const stderrStream = new PassThrough();
    this.docker.modem.demuxStream(stream, stdoutStream, stderrStream);

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let stdoutTruncated = false;
    let stderrTruncated = false;
    let hostTimedOut = false;

    stdoutStream.on("data", (chunk: Buffer) => {
      if (stdoutBytes >= MAX_CMD_STREAM_BYTES) {
        stdoutTruncated = true;
        return;
      }
      const remaining = MAX_CMD_STREAM_BYTES - stdoutBytes;
      if (chunk.length <= remaining) {
        stdoutChunks.push(chunk);
        stdoutBytes += chunk.length;
      } else {
        stdoutChunks.push(chunk.subarray(0, remaining));
        stdoutBytes += remaining;
        stdoutTruncated = true;
      }
    });

    stderrStream.on("data", (chunk: Buffer) => {
      if (stderrBytes >= MAX_CMD_STREAM_BYTES) {
        stderrTruncated = true;
        return;
      }
      const remaining = MAX_CMD_STREAM_BYTES - stderrBytes;
      if (chunk.length <= remaining) {
        stderrChunks.push(chunk);
        stderrBytes += chunk.length;
      } else {
        stderrChunks.push(chunk.subarray(0, remaining));
        stderrBytes += remaining;
        stderrTruncated = true;
      }
    });

    await new Promise<void>((resolve, reject) => {
      let settled = false;

      const finish = (err?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(hostTimer);
        signal?.removeEventListener("abort", onAbort);
        stdoutStream.end();
        stderrStream.end();
        if (err) {
          reject(err);
        } else {
          resolve();
        }
      };

      const onAbort = () => {
        stream.destroy();
        finish(new JobCancelledError());
      };

      const hostTimer = setTimeout(() => {
        hostTimedOut = true;
        stream.destroy();
        finish();
      }, timeoutMs + 5_000);

      if (signal) {
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener("abort", onAbort, { once: true });
      }

      stream.on("end", () => finish());
      stream.on("close", () => finish());
      stream.on("error", (err: Error) => {
        if (signal?.aborted) {
          finish(new JobCancelledError());
        } else {
          finish(err);
        }
      });
    });

    if (signal?.aborted) {
      throw new JobCancelledError();
    }

    let exitCode = hostTimedOut ? 124 : 1;
    if (!hostTimedOut) {
      try {
        const inspectData = await execInstance.inspect();
        exitCode = inspectData.ExitCode ?? 1;
      } catch {
        if (signal?.aborted) {
          throw new JobCancelledError();
        }
      }
    }

    const timedOut = hostTimedOut || exitCode === 124;
    const truncated = stdoutTruncated || stderrTruncated;

    let stdout = Buffer.concat(stdoutChunks).toString("utf8");
    let stderr = Buffer.concat(stderrChunks).toString("utf8");

    if (stdoutTruncated) {
      stdout += TRUNCATION_NOTICE;
    }
    if (stderrTruncated) {
      stderr += TRUNCATION_NOTICE;
    }

    return {
      exitCode,
      timedOut,
      truncated,
      stdout,
      stderr,
    };
  }

  async exportArchive(): Promise<Buffer> {
    const { stdout, stderr, exitCode } = await this.execRaw(
      ["tar", "-czf", "-", "-C", WORKSPACE_ROOT, "."],
      MAX_ARCHIVE_BYTES,
      ARCHIVE_TIMEOUT_MS
    );

    if (exitCode !== 0) {
      throw new Error(stderr || "Failed to export workspace archive.");
    }

    return stdout;
  }

  async importArchive(tarGzBuffer: Buffer): Promise<void> {
    if (tarGzBuffer.length === 0) {
      return;
    }

    if (tarGzBuffer.length > MAX_ARCHIVE_BYTES) {
      throw new Error(
        `Archive rejected: compressed size (${tarGzBuffer.length} bytes) exceeds ${MAX_ARCHIVE_BYTES} byte limit.`
      );
    }

    const tarBuffer = await gunzipAsync(tarGzBuffer, {
      maxOutputLength: MAX_ARCHIVE_BYTES,
    });

    if (tarBuffer.length === 0) {
      return;
    }

    const tmpArchivePath = "/tmp/workspace-snapshot.tar.gz";
    const initRes = await this.exec([
      "sh",
      "-c",
      ': > "$1"',
      "--",
      tmpArchivePath,
    ]);
    if (initRes.exitCode !== 0) {
      throw new Error(
        initRes.stderr || "Failed to initialize temporary workspace archive."
      );
    }

    for (
      let offset = 0;
      offset < tarGzBuffer.length;
      offset += WRITE_CHUNK_BYTES
    ) {
      const chunkB64 = tarGzBuffer
        .subarray(offset, offset + WRITE_CHUNK_BYTES)
        .toString("base64");

      const writeRes = await this.exec([
        "sh",
        "-c",
        'printf "%s" "$2" | base64 -d >> "$1"',
        "--",
        tmpArchivePath,
        chunkB64,
      ]);

      if (writeRes.exitCode !== 0) {
        throw new Error(
          writeRes.stderr || "Failed to stage workspace archive chunk."
        );
      }
    }

    const extractRes = await this.execRaw(
      [
        "sh",
        "-c",
        'tar -xzf "$1" -C "$2" && rm -f "$1"',
        "--",
        tmpArchivePath,
        WORKSPACE_ROOT,
      ],
      MAX_READ_BYTES,
      ARCHIVE_TIMEOUT_MS
    );

    if (extractRes.exitCode !== 0) {
      throw new Error(
        extractRes.stderr || "Failed to extract workspace archive."
      );
    }
  }

  async destroy(): Promise<void> {
    if (!this.destroyPromise) {
      this.destroyPromise = this.onDestroy();
    }
    await this.destroyPromise;
  }
}
