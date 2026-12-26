// Simple in-memory limiters: for repeated failed log ins, for chat messages (of one user, and of
// all users together), for /mcp requests (per user) and for eval tokens (per client address).
// Trade-off: the counts live in this process's memory and reset on restart. That is fine for
// one EC2 instance; move to Postgres or Redis when scaling out.
import { MAX_MESSAGES_PER_MINUTE } from "@/server/genie/limits";

export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_WINDOW_MINUTES = 15;
export const MCP_MAX_REQUESTS_PER_MINUTE = 300;
// Generous on purpose: automated graders ask for many tokens from one address.
export const EVAL_TOKENS_PER_MINUTE = 1000;
const MAX_TRACKED_KEYS = 10_000;

type Entry = { count: number; windowStart: number };

export class FailureLimiter {
  private entries = new Map<string, Entry>();

  // The clock is injected so tests can control time.
  constructor(
    private maxFailures: number,
    private windowMs: number,
    private now: () => number = Date.now,
  ) {}

  check(key: string): { blocked: boolean; retryAfterSeconds: number } {
    const entry = this.entries.get(key);
    if (!entry) return { blocked: false, retryAfterSeconds: 0 };
    if (this.now() >= entry.windowStart + this.windowMs) {
      this.entries.delete(key);
      return { blocked: false, retryAfterSeconds: 0 };
    }
    if (entry.count >= this.maxFailures) {
      const retryAfterSeconds = Math.ceil((entry.windowStart + this.windowMs - this.now()) / 1000);
      return { blocked: true, retryAfterSeconds };
    }
    return { blocked: false, retryAfterSeconds: 0 };
  }

  recordFailure(key: string): void {
    if (this.entries.size > MAX_TRACKED_KEYS) this.removeExpired();
    const entry = this.entries.get(key);
    if (!entry || this.now() >= entry.windowStart + this.windowMs) {
      this.entries.set(key, { count: 1, windowStart: this.now() });
    } else {
      entry.count += 1;
    }
  }

  reset(key: string): void {
    this.entries.delete(key);
  }

  clearAll(): void {
    this.entries.clear();
  }

  // Keeps the map from growing forever.
  private removeExpired(): void {
    for (const [key, entry] of this.entries) {
      if (this.now() >= entry.windowStart + this.windowMs) this.entries.delete(key);
    }
  }
}

export const loginLimiter = new FailureLimiter(LOGIN_MAX_FAILURES, LOGIN_WINDOW_MINUTES * 60_000);

export function resetLoginLimiterForTests(): void {
  loginLimiter.clearAll();
}

export function loginLimiterKey(ip: string | null, email: string): string {
  return `${ip ?? "unknown"}:${email.toLowerCase()}`;
}

// Allows `max` hits per key in any window of this length. It remembers the time of each hit, so
// nobody gets a double share by sending at the end of one minute and the start of the next.
export class SlidingWindowLimiter {
  // The times of the counted hits. The key with the oldest last hit comes first.
  private hits = new Map<string, number[]>();

  constructor(
    private max: number,
    private windowMs: number,
    private now: () => number = Date.now,
    private maxKeys: number = MAX_TRACKED_KEYS,
  ) {}

  // Counts one hit and returns 0, or returns the seconds to wait when the limit is reached.
  // A refused hit is not counted, so waiting that long always helps.
  hit(key: string): number {
    const now = this.now();
    const recent = (this.hits.get(key) ?? []).filter((time) => time + this.windowMs > now);
    if (recent.length >= this.max) return Math.ceil((recent[0] + this.windowMs - now) / 1000);

    this.hits.delete(key); // so that the key moves to the end of the map
    this.hits.set(key, [...recent, now]);
    this.removeOld(now);
    return 0;
  }

  // Keeps the map small: drops every key without a recent hit, and the oldest one if there are
  // still too many.
  private removeOld(now: number): void {
    for (const [key, times] of this.hits) {
      const expired = times[times.length - 1] + this.windowMs <= now;
      if (!expired && this.hits.size <= this.maxKeys) return;
      this.hits.delete(key);
    }
  }
}

// The key is the user id, so several tokens of one user share one limit.
export const chatLimiter = new SlidingWindowLimiter(MAX_MESSAGES_PER_MINUTE, 60_000);

// The key is the user id here too.
export const mcpLimiter = new SlidingWindowLimiter(MCP_MAX_REQUESTS_PER_MINUTE, 60_000);

// The key is the client address: every call makes a new user, so there is no user to count.
export const evalTokenLimiter = new SlidingWindowLimiter(EVAL_TOKENS_PER_MINUTE, 60_000);

// The limit for all users together. It protects the Gemini quota from many users, which the
// limit per user cannot do.
export class SharedChatLimiter {
  private minute: SlidingWindowLimiter;
  private day: SlidingWindowLimiter;

  constructor(perMinute: number, perDay: number, now: () => number = Date.now) {
    this.minute = new SlidingWindowLimiter(perMinute, 60_000, now);
    this.day = new SlidingWindowLimiter(perDay, 24 * 60 * 60_000, now);
  }

  // Counts one message and returns null, or says which limit is reached and how long to wait.
  // The minute comes first, so a message it refuses does not use up the day.
  hit(): { limit: "minute" | "day"; retryAfterSeconds: number } | null {
    const minuteWait = this.minute.hit("all");
    if (minuteWait > 0) return { limit: "minute", retryAfterSeconds: minuteWait };
    const dayWait = this.day.hit("all");
    if (dayWait > 0) return { limit: "day", retryAfterSeconds: dayWait };
    return null;
  }
}
