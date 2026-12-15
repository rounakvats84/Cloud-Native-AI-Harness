import type { Response } from "express";
import Redis from "ioredis";
import { env } from "../config/env";

const REDIS_INIT_TIMEOUT_MS = 5_000;

export function getJobEventsChannel(jobId: string): string {
  return `job:events:${jobId}`;
}

export interface JobStreamEventPayload {
  type:
    | "job_queued"
    | "job_started"
    | "iteration_start"
    | "tool_start"
    | "tool_end"
    | "llm_token"
    | "job_completed"
    | "job_failed"
    | "job_cancelled";
  jobId: string;
  timestamp: string;
  [key: string]: unknown;
}

export function isTerminalEventType(type: string): boolean {
  return (
    type === "job_completed" ||
    type === "job_failed" ||
    type === "job_cancelled"
  );
}

export function writeSseEvent(
  res: Response,
  event: JobStreamEventPayload
): void {
  if (res.writableEnded || res.destroyed) {
    return;
  }
  res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
}

let subRedis: Redis | null = null;
let pubRedis: Redis | null = null;
const channelListeners = new Map<
  string,
  Set<(event: JobStreamEventPayload) => void>
>();

function getSubClient(): Redis {
  if (!subRedis) {
    subRedis = new Redis(env.REDIS_URL, {
      connectTimeout: REDIS_INIT_TIMEOUT_MS,
      maxRetriesPerRequest: null,
      lazyConnect: true,
    });

    subRedis.on("message", (channel: string, rawMessage: string) => {
      const listeners = channelListeners.get(channel);
      if (!listeners || listeners.size === 0) {
        return;
      }

      let parsed: JobStreamEventPayload;
      try {
        parsed = JSON.parse(rawMessage) as JobStreamEventPayload;
      } catch {
        return;
      }

      for (const listener of listeners) {
        try {
          listener(parsed);
        } catch (err: unknown) {
          console.error("[api-gateway:events] SSE listener error:", err);
        }
      }
    });

    subRedis.on("error", (err) => {
      console.error("[api-gateway:events] Subscriber Redis error:", err);
    });
  }
  return subRedis;
}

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

export async function initJobStreamSubscriber(): Promise<void> {
  const sub = getSubClient();
  const pub = getPubClient();

  await Promise.race([
    (async () => {
      if (sub.status === "wait") {
        await sub.connect();
      }
      if (pub.status === "wait") {
        await pub.connect();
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
              `Timed out connecting SSE Pub/Sub subscriber to Redis at ${env.REDIS_URL}.`
            )
          ),
        REDIS_INIT_TIMEOUT_MS
      )
    ),
  ]);
}

export async function closeJobStreamSubscriber(): Promise<void> {
  channelListeners.clear();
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

export async function subscribeJobEvents(
  jobId: string,
  onEvent: (event: JobStreamEventPayload) => void
): Promise<() => Promise<void>> {
  const channel = getJobEventsChannel(jobId);
  const sub = getSubClient();

  let listeners = channelListeners.get(channel);
  const isFirst = !listeners;
  if (!listeners) {
    listeners = new Set();
    channelListeners.set(channel, listeners);
  }
  listeners.add(onEvent);

  if (isFirst) {
    await sub.subscribe(channel);
  }

  let released = false;
  return async () => {
    if (released) {
      return;
    }
    released = true;

    const set = channelListeners.get(channel);
    if (!set) {
      return;
    }
    set.delete(onEvent);
    if (set.size === 0) {
      channelListeners.delete(channel);
      await sub.unsubscribe(channel).catch(() => undefined);
    }
  };
}

export async function publishJobEvent(
  event: JobStreamEventPayload
): Promise<void> {
  try {
    const pub = getPubClient();
    await pub.publish(getJobEventsChannel(event.jobId), JSON.stringify(event));
  } catch (err: unknown) {
    console.error(
      `[api-gateway:events] Failed to publish ${event.type} for job=${event.jobId}:`,
      err
    );
  }
}
