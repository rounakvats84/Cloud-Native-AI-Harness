import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { Readable } from "stream";
import tar from "tar-stream";
import { createGunzip } from "zlib";
import { env } from "../config/env";

export const WORKSPACE_ID_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;
const USER_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const MAX_INSPECT_FILE_BYTES = 512 * 1024; // 512 KB per file
const MAX_INSPECT_TOTAL_BYTES = 10 * 1024 * 1024; // 10 MB total response cap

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

function normalizeArchivePath(entryName: string): string | null {
  const cleaned = entryName.replace(/^\.\/+/, "").replace(/^\/+/, "");
  if (!cleaned || cleaned === "." || cleaned.includes("..")) {
    return null;
  }
  return cleaned;
}

async function extractFilesFromTarGz(
  tarGzBuffer: Buffer
): Promise<Record<string, string>> {
  return new Promise<Record<string, string>>((resolve, reject) => {
    const files: Record<string, string> = {};
    let totalBytes = 0;

    const extract = tar.extract();
    const gunzip = createGunzip();
    const source = Readable.from(tarGzBuffer);

    extract.on("entry", (header, stream, next) => {
      if (header.type !== "file") {
        stream.resume();
        next();
        return;
      }

      const normalizedPath = normalizeArchivePath(header.name);
      if (!normalizedPath) {
        stream.resume();
        next();
        return;
      }

      const chunks: Buffer[] = [];
      let fileBytes = 0;
      let exceeded = false;

      stream.on("data", (chunk: unknown) => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
        fileBytes += buf.length;
        totalBytes += buf.length;
        if (
          fileBytes <= MAX_INSPECT_FILE_BYTES &&
          totalBytes <= MAX_INSPECT_TOTAL_BYTES
        ) {
          chunks.push(buf);
        } else {
          exceeded = true;
        }
      });

      stream.on("end", () => {
        files[normalizedPath] = exceeded
          ? "[File truncated: exceeded inspection size limit]"
          : Buffer.concat(chunks).toString("utf8");
        next();
      });

      stream.on("error", (err) => {
        next(err);
      });
    });

    extract.on("finish", () => resolve(files));
    extract.on("error", reject);
    gunzip.on("error", reject);
    source.on("error", reject);

    source.pipe(gunzip).pipe(extract);
  });
}

export interface R2StorageConfig {
  accountId: string;
  endpoint?: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
}

export class R2StorageService {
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

  async getWorkspaceFiles(
    userId: string,
    workspaceId: string
  ): Promise<Record<string, string> | null> {
    const snapshot = await this.getSnapshot(userId, workspaceId);
    if (snapshot === null) {
      return null;
    }
    return extractFilesFromTarGz(snapshot);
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

export const r2Storage = new R2StorageService({
  accountId: env.R2_ACCOUNT_ID,
  endpoint: env.R2_ENDPOINT,
  accessKeyId: env.R2_ACCESS_KEY_ID,
  secretAccessKey: env.R2_SECRET_ACCESS_KEY,
  bucketName: env.R2_BUCKET_NAME,
});
