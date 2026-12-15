import Redis from "ioredis";
import { env } from "../config";
import type { JobStreamEvent } from "./_types";

const REDIS_INIT_TIMEOUT_MS = 5_000;

export function getJobEventsChannel(jobId: string): string {
  return `job:events:${jobId}`;
}

export function getJobControlChannel(jobId: string): string {
  return `job:control:${jobId}`;
}

export function getJobCancelFlagKey(jobId: string): string {
  return `job:cancel:${jobId}`;
}

let pubRedis: Redis | null = null;
let subRedis: Redis | null = null;
const cancelWatchers = new Map<string, Set<() => void>>();

function getPubClient(): Redis {
  if (!pubRedis) {
    pubRedis = new Redis(env.REDIS_URL, {
      connectTimeout: REDIS_INIT_TIMEOUT_MS,
      maxRetriesPerRequest: null,
      lazyConnect: true,
    });
  }
  return pubRedis;
}

function getSubClient(): Redis {
  if (!subRedis) {
    subRedis = new Redis(env.REDIS_URL, {
      connectTimeout: REDIS_INIT_TIMEOUT_MS,
      maxRetriesPerRequest: null,
      lazyConnect: true,
    });

    subRedis.on("message", (channel: string, message: string) => {
      if (message !== "cancel") {
        return;
      }
      const listeners = cancelWatchers.get(channel);
      if (!listeners) {
        return;
      }
      for (const cb of listeners) {
        try {
          cb();
        } catch (err: unknown) {
          console.error("[worker:events] Cancel listener error:", err);
        }
      }
    });

    subRedis.on("error", (err) => {
      console.error("[worker:events] Subscriber Redis error:", err);
    });
  }
  return subRedis;
}

export async function initEventBus(): Promise<void> {
  const pub = getPubClient();
  const sub = getSubClient();

  await Promise.race([
    (async () => {
      if (pub.status === "wait") {
        await pub.connect();
      }
      if (sub.status === "wait") {
        await sub.connect();
      }
      const pong = await pub.ping();
      if (pong !== "PONG") {
        throw new Error(`Unexpected Redis PING response: ${pong}`);
      }
    })(),
    new Promise<never>((_, reject) =>
      setTimeout(
        () =>
          reject(
            new Error(
              `Timed out connecting event bus to Redis at ${env.REDIS_URL}.`
            )
          ),
        REDIS_INIT_TIMEOUT_MS
      )
    ),
  ]);
}

export async function closeEventBus(): Promise<void> {
  cancelWatchers.clear();

  const clients = [subRedis, pubRedis];
  subRedis = null;
  pubRedis = null;

  for (const client of clients) {
    if (!client) continue;
    try {
      await client.quit();
    } catch {
      client.disconnect();
    }
  }
}

export async function publishJobEvent(event: JobStreamEvent): Promise<void> {
  try {
    const pub = getPubClient();
    await pub.publish(getJobEventsChannel(event.jobId), JSON.stringify(event));
  } catch (err: unknown) {
    console.error(
      `[worker:events] Failed to publish ${event.type} for job=${event.jobId}:`,
      err
    );
  }
}

export async function isJobCancelRequested(jobId: string): Promise<boolean> {
  const pub = getPubClient();
  const flag = await pub.get(getJobCancelFlagKey(jobId));
  return flag === "1";
}

export async function clearJobCancelFlag(jobId: string): Promise<void> {
  try {
    const pub = getPubClient();
    await pub.del(getJobCancelFlagKey(jobId));
  } catch {
    // Ignore best-effort cleanup
  }
}

export async function watchJobCancel(
  jobId: string,
  onCancel: () => void
): Promise<() => Promise<void>> {
  const channel = getJobControlChannel(jobId);
  const sub = getSubClient();

  let listeners = cancelWatchers.get(channel);
  const isFirst = !listeners;
  if (!listeners) {
    listeners = new Set();
    cancelWatchers.set(channel, listeners);
  }
  listeners.add(onCancel);

  if (isFirst) {
    await sub.subscribe(channel);
  }

  let released = false;
  return async () => {
    if (released) {
      return;
    }
    released = true;

    const set = cancelWatchers.get(channel);
    if (!set) {
      return;
    }
    set.delete(onCancel);
    if (set.size === 0) {
      cancelWatchers.delete(channel);
      await sub.unsubscribe(channel).catch(() => undefined);
    }
  };
}
