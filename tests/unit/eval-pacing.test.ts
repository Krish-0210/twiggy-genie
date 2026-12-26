import { describe, expect, test } from "vitest";
import { canSend, MAX_IN_WINDOW, read429, RESERVE, waitBefore, WINDOW_MS } from "../../scripts/eval/pacing";

describe("waitBefore", () => {
  const NOW = 1_000_000;

  test("no wait with few or old requests", () => {
    expect(waitBefore([], NOW)).toBe(0);
    expect(waitBefore(Array(MAX_IN_WINDOW).fill(NOW), NOW)).toBe(0);
    expect(waitBefore(Array(50).fill(NOW - WINDOW_MS), NOW)).toBe(0);
  });

  test("waits just until at most 6 are younger than a minute, in any order", () => {
    const times = [7, 1, 2, 8, 3, 4, 5, 6].map((second) => NOW - 20_000 + second * 1000);
    const ms = waitBefore(times, NOW);
    expect(ms).toBe(42_000); // the second oldest is then a minute old
    expect(waitBefore(times, NOW + ms)).toBe(0);
    expect(waitBefore(times, NOW + ms - 1)).toBe(1);
  });
});

test("canSend keeps a reserve for the longest message", () => {
  expect(RESERVE).toBe(16);
  expect(canSend(14, 30)).toBe(true);
  expect(canSend(15, 30)).toBe(false);
});

describe("read429", () => {
  const body = (quotaId: string, delay: string) =>
    JSON.stringify({ error: { details: [{ violations: [{ quotaId }] }, { retryDelay: delay }] } }, null, 2);

  test("the minute limit with its wait, plus one second", () => {
    const text = body("GenerateRequestsPerMinutePerProjectPerModel-FreeTier", "34s");
    expect(read429(text, undefined)).toEqual({ daily: false, retryAfterMs: 35_000 });
    expect(read429(body("x", "34.2s"), {})).toEqual({ daily: false, retryAfterMs: 35_200 });
  });

  test("the daily limit", () => {
    expect(read429(body("GenerateRequestsPerDayPerProjectPerModel-FreeTier", "0s"), {})).toEqual({
      daily: true,
      retryAfterMs: 5_000,
    });
  });

  test("the header, in any case", () => {
    expect(read429(undefined, { "Retry-After": "10" }).retryAfterMs).toBe(11_000);
  });

  test("unknown means 65 s", () => {
    expect(read429(undefined, undefined)).toEqual({ daily: false, retryAfterMs: 65_000 });
    expect(read429("no json", { "retry-after": "Sun, 27 Dec 2026 10:00:00 GMT" }).retryAfterMs).toBe(65_000);
  });
});
