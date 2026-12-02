export interface StorageProvider {
  init(): Promise<void>;
  getSnapshot(userId: string, workspaceId: string): Promise<Buffer | null>;
  putSnapshot(userId: string, workspaceId: string, data: Buffer): Promise<void>;
  deleteSnapshot(userId: string, workspaceId: string): Promise<void>;
}
