import { env } from "../config";
import { DockerSandboxProvider } from "./_sandboxSetup";
import type {
  CommandResult,
  RunCommandOptions,
  Sandbox,
  SandboxProvider,
} from "./_types";

export {
  DockerSandboxProvider,
  type CommandResult,
  type RunCommandOptions,
  type Sandbox,
  type SandboxProvider,
};

// Production swap point: replace DockerSandboxProvider with a serverless container provider later
export const sandboxProvider: SandboxProvider = new DockerSandboxProvider(
  env.SANDBOX_IMAGE
);
