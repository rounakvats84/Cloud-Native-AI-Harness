import { env } from "../config";
import { DockerSandboxProvider } from "./_sandboxSetup";
import type { Sandbox, SandboxProvider } from "./_types";

export { DockerSandboxProvider, type Sandbox, type SandboxProvider };

// Production swap point: replace DockerSandboxProvider with a serverless container provider later
export const sandboxProvider: SandboxProvider = new DockerSandboxProvider(
  env.SANDBOX_IMAGE
);
