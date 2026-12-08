export interface Sandbox {
  readonly id: string;
  readFile(relativePath: string): Promise<string>;
  writeFile(relativePath: string, content: string): Promise<void>;
  listFiles(): Promise<string[]>;
  importArchive(tarGzBuffer: Buffer): Promise<void>;
  exportArchive(): Promise<Buffer>;
  destroy(): Promise<void>;
}

export interface SandboxProvider {
  init(): Promise<void>;
  create(): Promise<Sandbox>;
}
