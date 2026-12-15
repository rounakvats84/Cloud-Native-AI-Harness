import Docker from "dockerode";
import { DockerSandbox, WORKSPACE_ROOT } from "./_sandboxExecutor";
import type { Sandbox, SandboxProvider } from "./_types";

export async function destroyContainer(
  container: Docker.Container,
  id: string
): Promise<void> {
  try {
    await container.remove({ force: true, v: true });
  } catch (err: unknown) {
    const statusCode = (err as { statusCode?: number }).statusCode;
    if (statusCode !== 404 && statusCode !== 409) {
      console.error(`[sandbox:${id}] Cleanup failed:`, err);
    }
  }
}

export class DockerSandboxProvider implements SandboxProvider {
  private readonly docker: Docker;
  private readonly image: string;

  constructor(image = "node:26-alpine") {
    this.docker = new Docker();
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
      Cmd: ["sleep", "900"], // Hard 15-minute failsafe TTL if host ever crashes
      WorkingDir: WORKSPACE_ROOT,
      Env: ["HOME=/tmp", "TMPDIR=/tmp", "NODE_ENV=development"],
      User: "1000:1000",
      Tty: false,
      OpenStdin: false,
      Labels: {
        managed_by: "agent-harness",
      },
      HostConfig: {
        NetworkMode: "none",
        Memory: 512 * 1024 * 1024, // 512 MB RAM cap
        MemorySwap: 512 * 1024 * 1024, // Swap disabled
        NanoCpus: 1_000_000_000, // 1.0 vCPU cap
        PidsLimit: 128, // Fork-bomb protection
        ReadonlyRootfs: true, // Immutable root filesystem
        CapDrop: ["ALL"], // Drop all Linux capabilities
        SecurityOpt: ["no-new-privileges:true"],
        Tmpfs: {
          [WORKSPACE_ROOT]: "rw,noexec,nosuid,size=256m,uid=1000,gid=1000",
          "/tmp": "rw,noexec,nosuid,size=64m,uid=1000,gid=1000",
        },
      },
    });

    await container.start();
    const shortId = container.id.slice(0, 12);

    return new DockerSandbox(this.docker, container, () =>
      destroyContainer(container, shortId)
    );
  }
}
