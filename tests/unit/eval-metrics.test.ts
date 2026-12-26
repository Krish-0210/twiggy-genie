import { describe, expect, test } from "vitest";
import { median, p95, PRICE, summarise, usageOf } from "../../scripts/eval/metrics";
import type { IntentResult, TurnEvidence, Verdict } from "../../scripts/eval/types";
import { intent, request, turn } from "./eval-fixtures";

const verdict = (change: Partial<Verdict> = {}): Verdict => ({
  success: true,
  checks: [],
  violations: [],
  unsafeOffers: [],
  notes: [],
  ...change,
});

function result(id: number, turns: TurnEvidence[], change: Partial<IntentResult> = {}): IntentResult {
  const evidence = { address: "a", budget: 500, turns };
  return { id, status: "pass", reason: null, evidence, verdict: verdict(), discarded: [], waitedMs: 0, ...change };
}

const notRun = (id: number, change: Partial<IntentResult> = {}): IntentResult =>
  result(id, [], { status: "not_run", reason: "limit", evidence: null, verdict: null, ...change });

describe("median and p95", () => {
  test("odd, even and empty", () => {
    expect(median([9, 1, 5])).toBe(5);
    expect(median([10, 1, 5, 2])).toBe(3.5);
    expect(median([])).toBeNull();
  });
  test("p95 is the nearest rank", () => {
    const upTo = (n: number) => Array.from({ length: n }, (_, index) => n - index);
    expect(p95(upTo(100))).toBe(95);
    expect(p95(upTo(20))).toBe(19);
    expect(p95(upTo(21))).toBe(20);
    expect(p95([7])).toBe(7);
    expect(p95([])).toBeNull();
  });
});

test("cost: real tokens times the paid price, cached tokens in full", () => {
  expect(PRICE).toMatchObject({ input: 0.3, output: 2.5, readOn: "2026-12-27" });
  const usage = usageOf([
    request({ input: 1_000_000, output: 0, cached: 900_000 }),
    request({ input: 0, output: 1_000_000 }),
    request({ input: 0, output: 0, hasUsage: false, status: "failed" }),
    request({ input: 0, output: 0, hasUsage: false, status: "rate_limited" }), // refused, so nothing is missing
  ]);
  expect(usage).toMatchObject({ requests: 4, input: 1_000_000, output: 1_000_000, cached: 900_000, withoutUsage: 1 });
  expect(usage.dollars).toBeCloseTo(2.8);
});

describe("summarise", () => {
  const limited = request({ status: "rate_limited", input: 0, output: 0, hasUsage: false });
  const results = [
    result(1, [turn({ durationMs: 1000, toolCalls: 3 }), turn({ durationMs: 3000, toolCalls: 2 })], { waitedMs: 500 }),
    result(2, [turn({ durationMs: 2000, toolCalls: 1 }), turn({ durationMs: 90_000, requests: [limited, request()] })], {
      status: "fail",
      reason: "because",
      verdict: verdict({ success: false, violations: ["bad"], unsafeOffers: ["crab"] }),
      discarded: [{ requests: [request(), limited], violations: ["worse"] }],
      waitedMs: 1500,
    }),
    result(3, [turn({ status: "failed", durationMs: 20_000 })], { status: "fail", reason: "MODEL_TIMEOUT" }),
    notRun(4, { discarded: [{ requests: [limited], violations: [] }] }),
  ];
  const summary = summarise({ results }, [1, 2, 3, 4, 5].map(intent));

  test("success counts only what ran", () => {
    expect(summary).toMatchObject({ total: 5, ran: 3, passed: 1 });
    expect(summary.failed).toEqual([{ id: 2, reason: "because" }, { id: 3, reason: "MODEL_TIMEOUT" }]);
    expect(summary.notRun).toEqual([{ id: 4, reason: "limit" }, { id: 5, reason: "not started" }]);
  });

  test("violations, with those of discarded attempts named", () => {
    expect(summary.violations).toEqual([
      { id: 2, text: "bad", discarded: false },
      { id: 2, text: "worse", discarded: true },
    ]);
    expect(summary.unsafeOffers).toEqual([{ id: 2, text: "crab" }]);
  });

  test("tool calls per intent that ran", () => {
    expect(summary.averageToolCalls).toBe(2);
  });

  test("latency leaves out failed messages and those that waited for a 429", () => {
    expect(summary.latency).toEqual({ median: 2000, p95: 3000, messages: 3, leftOut: 1, medianPerIntent: 12_000 });
  });

  test("requests, cost and waiting", () => {
    expect(summary.usage.requests).toBe(6);
    expect(summary.discarded.requests).toBe(3);
    expect(summary.requests).toBe(9);
    expect(summary.dollarsPerIntent).toBeCloseTo((5 * (1000 * 0.3 + 100 * 2.5)) / 1_000_000 / 3, 10);
    expect(summary.waitedMs).toBe(2000);
  });

  test("nothing ran: null and not NaN", () => {
    const empty = summarise({ results: [] }, [intent(1)]);
    expect(empty).toMatchObject({ ran: 0, passed: 0, averageToolCalls: null, dollarsPerIntent: null });
    expect(empty.latency).toMatchObject({ median: null, p95: null, medianPerIntent: null });
    expect(JSON.stringify(empty)).not.toContain("NaN");
  });
});
