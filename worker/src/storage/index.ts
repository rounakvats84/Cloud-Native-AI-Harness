import { env } from "../config";
import {
  InvalidWorkspaceIdError,
  R2StorageProvider,
  validateWorkspaceId,
  WORKSPACE_ID_REGEX,
  type R2StorageConfig,
} from "./_r2Storage";
import type { StorageProvider } from "./_types";

export {
  InvalidWorkspaceIdError,
  R2StorageProvider,
  validateWorkspaceId,
  WORKSPACE_ID_REGEX,
  type R2StorageConfig,
  type StorageProvider,
};

export const storageProvider: StorageProvider = new R2StorageProvider({
  accountId: env.R2_ACCOUNT_ID,
  endpoint: env.R2_ENDPOINT,
  accessKeyId: env.R2_ACCESS_KEY_ID,
  secretAccessKey: env.R2_SECRET_ACCESS_KEY,
  bucketName: env.R2_BUCKET_NAME,
});
