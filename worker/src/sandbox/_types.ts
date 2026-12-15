export interface CommandResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  timedOut: boolean;
  truncated: boolean;
}

export interface RunCommandOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface Sandbox {
  readonly id: string;
  listFiles(subPath?: string): Promise<string[]>;
  readFile(relativePath: string): Promise<string>;
  writeFile(relativePath: string, content: string): Promise<void>;
  editFile(
    relativePath: string,
    oldText: string,
    newText: string
  ): Promise<void>;
  deleteFile(relativePath: string): Promise<void>;
  runCommand(
    command: string,
    options?: RunCommandOptions
  ): Promise<CommandResult>;
  importArchive(tarGzBuffer: Buffer): Promise<void>;
  exportArchive(): Promise<Buffer>;
  destroy(): Promise<void>;
}

export interface SandboxProvider {
  init(): Promise<void>;
  create(): Promise<Sandbox>;
}
