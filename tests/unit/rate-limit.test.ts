import { describe, expect, test } from "vitest";
import {
  EVAL_TOKENS_PER_MINUTE,
  FailureLimiter,
  loginLimiterKey,
  MCP_MAX_REQUESTS_PER_MINUTE,
  SlidingWindowLimiter,
} from "@/server/lib/rate-limit";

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

describe("SlidingWindowLimiter", () => {
  const MINUTE_MS = 60_000;

  function makeSliding(max: number, maxKeys?: number) {
    let t = 0;
    const limiter = new SlidingWindowLimiter(max, MINUTE_MS, () => t, maxKeys);
    return { limiter, setTime: (value: number) => (t = value) };
  }

  test("refuses the hit after the last allowed one, and says how long to wait", () => {
    const { limiter, setTime } = makeSliding(2);
    expect(limiter.hit("a")).toBe(0);
    setTime(20_000);
    expect(limiter.hit("a")).toBe(0);
    setTime(20_500);
    expect(limiter.hit("a")).toBe(40); // the first hit ends at 60 s
    expect(limiter.hit("b")).toBe(0); // another key is not affected
  });

  test("waiting that long helps, even when refused hits came in between", () => {
    const { limiter, setTime } = makeSliding(1);
    limiter.hit("a");
    for (let second = 1; second < 60; second++) {
      setTime(second * 1000);
      expect(limiter.hit("a")).toBe(60 - second);
    }
    setTime(MINUTE_MS);
    expect(limiter.hit("a")).toBe(0);
  });

  test("no double share around the end of a minute", () => {
    const { limiter, setTime } = makeSliding(2);
    setTime(59_000);
    limiter.hit("a");
    limiter.hit("a");
    setTime(61_000);
    expect(limiter.hit("a")).toBe(58);
  });

  test("remembers no more than the given number of keys, and forgets the oldest first", () => {
    const { limiter, setTime } = makeSliding(1, 2);
    for (const [index, key] of ["a", "b", "c"].entries()) {
      setTime(index);
      limiter.hit(key);
    }
    expect(limiter.hit("b")).toBeGreaterThan(0);
    expect(limiter.hit("c")).toBeGreaterThan(0);
    expect(limiter.hit("a")).toBe(0); // was forgotten
  });
});

describe("the limits on /mcp and on eval tokens", () => {
  test.each([
    ["/mcp", MCP_MAX_REQUESTS_PER_MINUTE, 300],
    ["eval tokens", EVAL_TOKENS_PER_MINUTE, 1000],
  ])("%s: requests up to the limit pass, the next one does not, and it works again after the window", (_name, max, expected) => {
    expect(max).toBe(expected);
    let t = 0;
    const limiter = new SlidingWindowLimiter(max, 60_000, () => t);
    for (let i = 0; i < expected; i++) expect(limiter.hit("a")).toBe(0);
    expect(limiter.hit("a")).toBe(60);
    t = 60_000;
    expect(limiter.hit("a")).toBe(0);
  });
});
