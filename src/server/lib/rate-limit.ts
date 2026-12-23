// Simple in-memory limiter for repeated failed log ins.
// Trade-off: the counts live in this process's memory and reset on restart. That is fine for
// one EC2 instance; move to Postgres or Redis when scaling out.
// It only limits log in. /api/eval/token is intentionally not limited.
export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_WINDOW_MINUTES = 15;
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
