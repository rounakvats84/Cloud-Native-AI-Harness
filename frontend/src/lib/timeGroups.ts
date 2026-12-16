import type { ThreadSummary } from "../types/api";

export interface ThreadGroup {
  label: "Today" | "Yesterday" | "Last 7 days" | "Older";
  threads: ThreadSummary[];
}

export function groupThreadsByTime(threads: ThreadSummary[]): ThreadGroup[] {
  const now = new Date();
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate()
  ).getTime();
  const startOfYesterday = startOfToday - 24 * 60 * 60 * 1000;
  const startOfSevenDays = startOfToday - 7 * 24 * 60 * 60 * 1000;

  const buckets: Record<ThreadGroup["label"], ThreadSummary[]> = {
    Today: [],
    Yesterday: [],
    "Last 7 days": [],
    Older: [],
  };

  for (const thread of threads) {
    const ts = new Date(thread.updatedAt).getTime();
    if (ts >= startOfToday) {
      buckets.Today.push(thread);
    } else if (ts >= startOfYesterday) {
      buckets.Yesterday.push(thread);
    } else if (ts >= startOfSevenDays) {
      buckets["Last 7 days"].push(thread);
    } else {
      buckets.Older.push(thread);
    }
  }

  const order: ThreadGroup["label"][] = [
    "Today",
    "Yesterday",
    "Last 7 days",
    "Older",
  ];

  return order
    .filter((label) => buckets[label].length > 0)
    .map((label) => ({ label, threads: buckets[label] }));
}
