// Staying inside the free tier. It allows 15 requests a minute and 500 a day, shared with the live
// site. We never wait inside a turn, because that would break its time limits and its latency.
import type { RateLimit } from "./types";

export const WINDOW_MS = 60_000;

// One message is at most 8 model steps, and 6 + 8 is still under 15.
export const MAX_IN_WINDOW = 6;

// 8 steps, and each may be repeated once by the SDK.
export const RESERVE = 16;

const UNKNOWN_WAIT_MS = 65_000;
const MIN_WAIT_MS = 5_000;

// How long to wait before the next message: until at most MAX_IN_WINDOW requests are younger than
// a minute.
export function waitBefore(requestTimes: number[], now: number): number {
  const recent = requestTimes.filter((time) => now - time < WINDOW_MS).sort((a, b) => a - b);
  if (recent.length <= MAX_IN_WINDOW) return 0;
  return recent[recent.length - MAX_IN_WINDOW - 1] + WINDOW_MS - now;
}

// False when the next message could go over the limit of requests.
export function canSend(used: number, max: number): boolean {
  return used + RESERVE <= max;
}

// What a 429 says: whether the day's quota is used up, and how long to wait.
export function read429(body: string | undefined, headers: Record<string, string> | undefined): RateLimit {
  const inBody = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/.exec(body ?? "")?.[1];
  const inHeader = Object.entries(headers ?? {}).find(([name]) => name.toLowerCase() === "retry-after")?.[1];
  const text = inBody ?? inHeader?.trim() ?? "";
  const known = /^\d+(\.\d+)?$/.test(text); // the header may also be a date
  return {
    daily: /PerDay/i.test(body ?? ""),
    retryAfterMs: known ? Math.max(MIN_WAIT_MS, Math.ceil(Number(text) * 1000) + 1000) : UNKNOWN_WAIT_MS,
  };
}
