import Docker from "dockerode";
import path from "path";
import { PassThrough } from "stream";
import { promisify } from "util";
import zlib from "zlib";
import type { Sandbox } from "./_types";

export const WORKSPACE_ROOT = "/workspace";
const MAX_READ_BYTES = 512 * 1024; // 512 KB max per file read
const MAX_WRITE_BYTES = 1024 * 1024; // 1 MB max per file write
const MAX_ARCHIVE_BYTES = 50 * 1024 * 1024; // 50 MB max workspace archive
const EXEC_TIMEOUT_MS = 15_000; // 15s max per container op
const ARCHIVE_TIMEOUT_MS = 30_000; // 30s max for tar archive export
const WRITE_CHUNK_BYTES = 32 * 1024; // 32 KB raw (~43 KB base64, safely under ARG_MAX)

const gunzipAsync = promisify(zlib.gunzip);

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

export class DockerSandbox implements Sandbox {
  public readonly id: string;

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

  async listFiles(): Promise<string[]> {
    const { stdout, exitCode } = await this.exec([
      "find",
      WORKSPACE_ROOT,
      "-maxdepth",
      "4",
      "-type",
      "f",
    ]);

    if (exitCode !== 0 || !stdout.trim()) {
      return [];
    }

    return stdout
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((fullPath) => path.posix.relative(WORKSPACE_ROOT, fullPath))
      .sort();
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

    // Validate gzip integrity and guard against decompression bombs on the host
    const tarBuffer = await gunzipAsync(tarGzBuffer, {
      maxOutputLength: MAX_ARCHIVE_BYTES,
    });

    if (tarBuffer.length === 0) {
      return;
    }

    // Stage the verified .tar.gz into the writable /tmp tmpfs and extract into
    // /workspace as 1000:1000. Docker's putArchive API rejects containers with
    // ReadonlyRootfs: true even for tmpfs mounts, and chunked base64 staging
    // works identically across Windows named pipes, macOS, and Linux while
    // keeping ReadonlyRootfs: true intact and guaranteeing 1000:1000 ownership.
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
    await this.onDestroy();
  }
}
