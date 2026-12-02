import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import type { StorageProvider } from "./_types";

export const WORKSPACE_ID_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;
const USER_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

export class InvalidWorkspaceIdError extends Error {
  constructor(workspaceId: string) {
    super(
      `Invalid workspaceId "${workspaceId}". Must match ${WORKSPACE_ID_REGEX.source}.`
    );
    this.name = "InvalidWorkspaceIdError";
  }
}

export function validateWorkspaceId(workspaceId: string): string {
  if (!WORKSPACE_ID_REGEX.test(workspaceId)) {
    throw new InvalidWorkspaceIdError(workspaceId);
  }
  return workspaceId;
}

function buildSnapshotKey(userId: string, workspaceId: string): string {
  if (!USER_ID_REGEX.test(userId)) {
    throw new Error("Invalid userId for workspace storage key.");
  }
  const validWorkspaceId = validateWorkspaceId(workspaceId);
  return `workspaces/${userId}/${validWorkspaceId}/snapshot.tar.gz`;
}

function isNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== "object") {
    return false;
  }
  const candidate = err as {
    name?: string;
    Code?: string;
    $metadata?: { httpStatusCode?: number };
  };
  return (
    candidate.name === "NoSuchKey" ||
    candidate.name === "NotFound" ||
    candidate.Code === "NoSuchKey" ||
    candidate.$metadata?.httpStatusCode === 404
  );
}

function sanitizeConfigValue(value: string): string {
  return value.trim().replace(/^["']|["']$/g, "").trim();
}

export interface R2StorageConfig {
  accountId: string;
  endpoint?: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
}

export class R2StorageProvider implements StorageProvider {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(config: R2StorageConfig) {
    const accountId = sanitizeConfigValue(config.accountId);
    const customEndpoint = config.endpoint
      ? sanitizeConfigValue(config.endpoint)
      : "";
    const endpoint = (
      customEndpoint || `https://${accountId}.r2.cloudflarestorage.com`
    ).replace(/\/+$/, "");

    this.bucket = sanitizeConfigValue(config.bucketName);
    this.client = new S3Client({
      region: "auto",
      endpoint,
      forcePathStyle: true,
      credentials: {
        accessKeyId: sanitizeConfigValue(config.accessKeyId),
        secretAccessKey: sanitizeConfigValue(config.secretAccessKey),
      },
    });
  }

  async init(): Promise<void> {
    await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
  }

  async getSnapshot(userId: string, workspaceId: string): Promise<Buffer | null> {
    const key = buildSnapshotKey(userId, workspaceId);
    try {
      const response = await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: key,
        })
      );

      if (!response.Body) {
        return null;
      }

      const bytes = await response.Body.transformToByteArray();
      return Buffer.from(bytes);
    } catch (err: unknown) {
      if (isNotFoundError(err)) {
        return null;
      }
      throw err;
    }
  }

  async putSnapshot(
    userId: string,
    workspaceId: string,
    data: Buffer
  ): Promise<void> {
    const key = buildSnapshotKey(userId, workspaceId);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: data,
        ContentType: "application/gzip",
      })
    );
  }

  async deleteSnapshot(userId: string, workspaceId: string): Promise<void> {
    const key = buildSnapshotKey(userId, workspaceId);
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.bucket,
        Key: key,
      })
    );
  }
}
