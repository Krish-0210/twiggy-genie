import { describe, expect, test } from "vitest";
import { FailureLimiter, loginLimiterKey } from "@/server/lib/rate-limit";

const WINDOW_MS = 15 * 60_000;

function makeLimiter() {
  let t = 0;
  const limiter = new FailureLimiter(5, WINDOW_MS, () => t);
  return { limiter, setTime: (value: number) => (t = value) };
}

describe("FailureLimiter", () => {
  test("blocks only after the 5th failure", () => {
    const { limiter } = makeLimiter();
    for (let i = 0; i < 4; i++) limiter.recordFailure("k");
    expect(limiter.check("k").blocked).toBe(false);
    limiter.recordFailure("k");
    const result = limiter.check("k");
    expect(result.blocked).toBe(true);
    expect(result.retryAfterSeconds).toBe(900);
  });

  test("unblocks after the window passes", () => {
    const { limiter, setTime } = makeLimiter();
    for (let i = 0; i < 5; i++) limiter.recordFailure("k");
    setTime(WINDOW_MS + 1);
    expect(limiter.check("k").blocked).toBe(false);
  });

  test("reset unblocks immediately", () => {
    const { limiter } = makeLimiter();
    for (let i = 0; i < 5; i++) limiter.recordFailure("k");
    limiter.reset("k");
    expect(limiter.check("k").blocked).toBe(false);
  });

  test("keys are independent", () => {
    const { limiter } = makeLimiter();
    for (let i = 0; i < 5; i++) limiter.recordFailure("a");
    expect(limiter.check("a").blocked).toBe(true);
    expect(limiter.check("b").blocked).toBe(false);
  });

  test("loginLimiterKey lowercases the email and handles a missing ip", () => {
    expect(loginLimiterKey(null, "A@X.com")).toBe("unknown:a@x.com");
    expect(loginLimiterKey("1.2.3.4", "a@x.com")).toBe("1.2.3.4:a@x.com");
  });
});
