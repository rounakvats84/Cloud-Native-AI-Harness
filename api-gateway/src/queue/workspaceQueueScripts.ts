import type Redis from "ioredis";
import type { WorkspaceTaskPayload } from "./queueInterface";

export const JOB_META_TTL_SECONDS = 86_400; // 24 hours
export const JOB_CANCEL_FLAG_TTL_SECONDS = 3_600; // 1 hour

export interface ParkedJobMetadata {
  jobId: string;
  userId: string;
  workspaceId: string;
  workspaceSlug: string;
  threadId: string;
  status: "queued";
  createdAt: string;
}

export function getActiveGateKey(
  userId: string,
  workspaceSlug: string
): string {
  return `ws:active:${userId}:${workspaceSlug}`;
}

export function getPendingListKey(
  userId: string,
  workspaceSlug: string
): string {
  return `ws:pending:${userId}:${workspaceSlug}`;
}

export function getJobMetaKey(jobId: string): string {
  return `job:meta:${jobId}`;
}

export function getJobControlChannel(jobId: string): string {
  return `job:control:${jobId}`;
}

export function getJobCancelFlagKey(jobId: string): string {
  return `job:cancel:${jobId}`;
}

const ENQUEUE_LUA_SCRIPT = `
redis.call('SET', KEYS[3], ARGV[4], 'EX', tonumber(ARGV[5]))

if redis.call('EXISTS', KEYS[1]) == 0 then
  local pendingLen = redis.call('LLEN', KEYS[2])
  if pendingLen > 0 then
    redis.call('RPUSH', KEYS[2], ARGV[2])
    local oldestRaw = redis.call('LPOP', KEYS[2])
    local oldest = cjson.decode(oldestRaw)
    redis.call('SET', KEYS[1], oldest.jobId, 'PX', tonumber(ARGV[3]))
    return { 2, oldestRaw, pendingLen }
  else
    redis.call('SET', KEYS[1], ARGV[1], 'PX', tonumber(ARGV[3]))
    return { 1, ARGV[2], 0 }
  end
end

local pos = redis.call('RPUSH', KEYS[2], ARGV[2])
return { 0, '', pos }
`;

const ROLLBACK_PROMOTE_LUA_SCRIPT = `
if ARGV[2] == '1' then
  redis.call('DEL', KEYS[3])
end

if redis.call('GET', KEYS[1]) ~= ARGV[1] then
  return nil
end

local nextRaw = redis.call('LPOP', KEYS[2])
if nextRaw then
  local nextJob = cjson.decode(nextRaw)
  redis.call('SET', KEYS[1], nextJob.jobId, 'PX', tonumber(ARGV[3]))
  return nextRaw
end

redis.call('DEL', KEYS[1])
return nil
`;

/**
 * Atomic Remove-From-Pending Lua Script:
 * Removes a parked jobId from ws:pending:{userId}:{workspaceSlug} and deletes job:meta:{jobId}.
 *
 * KEYS:
 *   [1] ws:pending:{userId}:{workspaceSlug}
 *   [2] job:meta:{jobId}
 * ARGV:
 *   [1] jobId
 *
 * Returns 1 if found and removed, 0 otherwise.
 */
const REMOVE_FROM_PENDING_LUA_SCRIPT = `
local items = redis.call('LRANGE', KEYS[1], 0, -1)
for _, raw in ipairs(items) do
  local ok, parsed = pcall(cjson.decode, raw)
  if ok and parsed and parsed.jobId == ARGV[1] then
    local removed = redis.call('LREM', KEYS[1], 1, raw)
    if removed > 0 then
      redis.call('DEL', KEYS[2])
      return 1
    end
  end
end
return 0
`;

export interface AtomicEnqueueOutput {
  code: 0 | 1 | 2;
  promotedPayload: WorkspaceTaskPayload | null;
  queuePosition: number;
}

export async function runAtomicEnqueue(
  redis: Redis,
  payload: WorkspaceTaskPayload,
  activeTtlMs: number
): Promise<AtomicEnqueueOutput> {
  const activeKey = getActiveGateKey(payload.userId, payload.workspaceSlug);
  const pendingKey = getPendingListKey(payload.userId, payload.workspaceSlug);
  const metaKey = getJobMetaKey(payload.jobId);

  const meta: ParkedJobMetadata = {
    jobId: payload.jobId,
    userId: payload.userId,
    workspaceId: payload.workspaceId,
    workspaceSlug: payload.workspaceSlug,
    threadId: payload.threadId,
    status: "queued",
    createdAt: payload.enqueuedAt,
  };

  const rawResult = (await redis.eval(
    ENQUEUE_LUA_SCRIPT,
    3,
    activeKey,
    pendingKey,
    metaKey,
    payload.jobId,
    JSON.stringify(payload),
    String(activeTtlMs),
    JSON.stringify(meta),
    String(JOB_META_TTL_SECONDS)
  )) as [number, string, number];

  const code = Number(rawResult[0]) as 0 | 1 | 2;
  const promotedRaw = rawResult[1];
  const queuePosition = Number(rawResult[2]);

  const promotedPayload =
    (code === 1 || code === 2) && promotedRaw
      ? (JSON.parse(promotedRaw) as WorkspaceTaskPayload)
      : null;

  return {
    code,
    promotedPayload,
    queuePosition,
  };
}

export async function runRollbackAfterQueueFailure(
  redis: Redis,
  userId: string,
  workspaceSlug: string,
  promotedJobId: string,
  deleteMeta: boolean,
  activeTtlMs: number
): Promise<WorkspaceTaskPayload | null> {
  const activeKey = getActiveGateKey(userId, workspaceSlug);
  const pendingKey = getPendingListKey(userId, workspaceSlug);
  const metaKey = getJobMetaKey(promotedJobId);

  const nextRaw = (await redis.eval(
    ROLLBACK_PROMOTE_LUA_SCRIPT,
    3,
    activeKey,
    pendingKey,
    metaKey,
    promotedJobId,
    deleteMeta ? "1" : "0",
    String(activeTtlMs)
  )) as string | null;

  return nextRaw ? (JSON.parse(nextRaw) as WorkspaceTaskPayload) : null;
}

export async function runRemoveFromPending(
  redis: Redis,
  userId: string,
  workspaceSlug: string,
  jobId: string
): Promise<boolean> {
  const pendingKey = getPendingListKey(userId, workspaceSlug);
  const metaKey = getJobMetaKey(jobId);

  const removed = Number(
    await redis.eval(
      REMOVE_FROM_PENDING_LUA_SCRIPT,
      2,
      pendingKey,
      metaKey,
      jobId
    )
  );

  return removed === 1;
}

export async function findParkedQueuePosition(
  redis: Redis,
  userId: string,
  workspaceSlug: string,
  jobId: string
): Promise<number | undefined> {
  const pendingKey = getPendingListKey(userId, workspaceSlug);
  const items = await redis.lrange(pendingKey, 0, -1);
  for (let i = 0; i < items.length; i += 1) {
    try {
      const parsed = JSON.parse(items[i]) as { jobId?: string };
      if (parsed.jobId === jobId) {
        return i + 1;
      }
    } catch {
      // Ignore malformed entry
    }
  }
  return undefined;
}
