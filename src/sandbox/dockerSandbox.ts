import Docker from "dockerode";
import path from "path";
import { PassThrough } from "stream";
import { Sandbox, SandboxProvider } from "./types";

const WORKSPACE_ROOT = "/workspace";
const MAX_READ_BYTES = 128 * 1024; // 128 KB max per file read
const MAX_WRITE_BYTES = 256 * 1024; // 256 KB max per file write
const EXEC_TIMEOUT_MS = 10_000; // 10s max per container op
const WRITE_CHUNK_BYTES = 32 * 1024; // 32 KB raw (~43 KB base64, safely under ARG_MAX)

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

class DockerSandbox implements Sandbox {
  public readonly id: string;

  constructor(
    private readonly docker: Docker,
    private readonly container: Docker.Container
  ) {
    this.id = container.id.slice(0, 12);
  }

  private async exec(
    cmd: string[]
  ): Promise<{ stdout: string; stderr: string; exitCode: number }> {
    const execInstance = await this.container.exec({
      Cmd: cmd,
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
      if (totalStdoutBytes + chunk.length <= MAX_READ_BYTES) {
        stdoutChunks.push(chunk);
        totalStdoutBytes += chunk.length;
      } else {
        truncated = true;
      }
    });

    stderrStream.on("data", (chunk: Buffer) => {
      if (stderrChunks.length < 16) {
        stderrChunks.push(chunk);
      }
    });

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        stream.destroy();
        reject(new Error(`Sandbox command timed out after ${EXEC_TIMEOUT_MS}ms`));
      }, EXEC_TIMEOUT_MS);

      stream.on("end", () => {
        clearTimeout(timer);
        resolve();
      });

      stream.on("error", (err: Error) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    const inspectData = await execInstance.inspect();
    const exitCode = inspectData.ExitCode ?? 1;

    if (truncated) {
      throw new Error(`File output exceeded maximum limit of ${MAX_READ_BYTES} bytes.`);
    }

    return {
      stdout: Buffer.concat(stdoutChunks).toString("utf8"),
      stderr: Buffer.concat(stderrChunks).toString("utf8").trim(),
      exitCode,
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

    // 1. Create parent directories and truncate/create target file safely
    const initRes = await this.exec([
      "sh",
      "-c",
      'mkdir -p "$(dirname "$1")" && : > "$1"',
      "--",
      safePath,
    ]);

    if (initRes.exitCode !== 0) {
      throw new Error(initRes.stderr || `Failed to initialize file "${relativePath}".`);
    }

    // 2. Write content in base64 chunks (immune to quotes, newlines, or shell injection)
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
        throw new Error(writeRes.stderr || `Failed to write chunk to "${relativePath}".`);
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
      .map((fullPath) => path.posix.relative(WORKSPACE_ROOT, fullPath));
  }

  async destroy(): Promise<void> {
    try {
      await this.container.remove({ force: true, v: true });
    } catch (err: unknown) {
      const statusCode = (err as { statusCode?: number }).statusCode;
      if (statusCode !== 404) {
        console.error(`[sandbox:${this.id}] Cleanup failed:`, err);
      }
    }
  }
}

export class DockerSandboxProvider implements SandboxProvider {
  private readonly docker: Docker;
  private readonly image: string;

  constructor(image = "alpine:3.20") {
    this.docker = new Docker(); // Auto-detects Linux/Mac socket or Windows named pipe
    this.image = image;
  }

  async init(): Promise<void> {
    await this.docker.ping();

    try {
      await this.docker.getImage(this.image).inspect();
    } catch {
      console.log(`[docker] Pulling sandbox image "${this.image}"...`);
      const pullStream = await this.docker.pull(this.image);
      await new Promise<void>((resolve, reject) => {
        this.docker.modem.followProgress(pullStream, (err: Error | null) => {
          if (err) {
            reject(err);
          } else {
            resolve();
          }
        });
      });
      console.log(`[docker] Image "${this.image}" ready.`);
    }
  }

  async create(): Promise<Sandbox> {
    const container = await this.docker.createContainer({
      Image: this.image,
      Cmd: ["sleep", "600"], // Hard 10-minute failsafe TTL if host ever crashes
      WorkingDir: WORKSPACE_ROOT,
      User: "1000:1000",
      Tty: false,
      OpenStdin: false,
      Labels: {
        managed_by: "agent-harness-v0",
      },
      HostConfig: {
        NetworkMode: "none",                  // Zero internet/LAN access
        Memory: 128 * 1024 * 1024,            // 128 MB RAM cap
        MemorySwap: 128 * 1024 * 1024,        // Disable swap
        NanoCpus: 500_000_000,                // 0.5 vCPU cap
        PidsLimit: 64,                        // Prevent fork bombs
        ReadonlyRootfs: true,                 // Immutable root filesystem
        CapDrop: ["ALL"],                     // Drop all Linux capabilities
        SecurityOpt: ["no-new-privileges:true"],
        Tmpfs: {
          // Writable, size-capped workspace (64 MB max, no executing binaries)
          [WORKSPACE_ROOT]: "rw,noexec,nosuid,size=64m,uid=1000,gid=1000",
        },
      },
    });

    await container.start();
    return new DockerSandbox(this.docker, container);
  }
}