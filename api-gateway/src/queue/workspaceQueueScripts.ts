import type Redis from "ioredis";
import type { WorkspaceTaskPayload } from "./queueInterface";

export const JOB_META_TTL_SECONDS = 86_400; // 24 hours

export interface ParkedJobMetadata {
  jobId: string;
  userId: string;
  workspaceId: string;
  status: "queued";
  createdAt: string;
}

export function getActiveGateKey(userId: string, workspaceId: string): string {
  return `ws:active:${userId}:${workspaceId}`;
}

export function getPendingListKey(userId: string, workspaceId: string): string {
  return `ws:pending:${userId}:${workspaceId}`;
}

export function getJobMetaKey(jobId: string): string {
  return `job:meta:${jobId}`;
}

/**
 * Atomic Enqueue Lua Script (Two-Tier Keyed Fair Queue)
 *
 * KEYS:
 *   [1] ws:active:{userId}:{workspaceId}
 *   [2] ws:pending:{userId}:{workspaceId}
 *   [3] job:meta:{jobId}
 *
 * ARGV:
 *   [1] jobId
 *   [2] payloadJson
 *   [3] activeTtlMs
 *   [4] metaJson
 *   [5] metaTtlSec
 *
 * Returns [code, promotedPayloadJson, queuePosition]:
 *   code = 1: workspace was idle & pending empty -> current job promoted to BullMQ (queuePosition = 0)
 *   code = 2: workspace was idle but had orphaned pending items -> oldest recovered item promoted to BullMQ,
 *             current job parked at tail (queuePosition = previous pendingLen)
 *   code = 0: workspace is active -> current job parked in ws:pending (queuePosition = 1, 2, ...)
 */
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

/**
 * Rollback Lua Script: called ONLY if bullmqQueue.add() fails after Lua set ws:active.
 * Prevents leaving the workspace wedged with a dead active gate.
 *
 * KEYS:
 *   [1] ws:active:{userId}:{workspaceId}
 *   [2] ws:pending:{userId}:{workspaceId}
 *   [3] job:meta:{failedJobId}
 *
 * ARGV:
 *   [1] promotedJobId
 *   [2] shouldDeleteMeta ("1" | "0")
 *   [3] activeTtlMs
 *
 * Returns nextRaw if another waiting job was promoted to take over, or nil.
 */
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
  const activeKey = getActiveGateKey(payload.userId, payload.workspaceId);
  const pendingKey = getPendingListKey(payload.userId, payload.workspaceId);
  const metaKey = getJobMetaKey(payload.jobId);

  const meta: ParkedJobMetadata = {
    jobId: payload.jobId,
    userId: payload.userId,
    workspaceId: payload.workspaceId,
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
  workspaceId: string,
  promotedJobId: string,
  deleteMeta: boolean,
  activeTtlMs: number
): Promise<WorkspaceTaskPayload | null> {
  const activeKey = getActiveGateKey(userId, workspaceId);
  const pendingKey = getPendingListKey(userId, workspaceId);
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

export async function findParkedQueuePosition(
  redis: Redis,
  userId: string,
  workspaceId: string,
  jobId: string
): Promise<number | undefined> {
  const pendingKey = getPendingListKey(userId, workspaceId);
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
