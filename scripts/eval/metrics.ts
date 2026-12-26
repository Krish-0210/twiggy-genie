// The numbers of a run. An intent that did not run is in no average, and it is never a pass.
import type { Intent, IntentResult, Request, RunFile } from "./types";

// The standard paid tier of gemini-3.5-flash-lite, in dollars for a million tokens. Output includes
// the thinking tokens. The page redirects to https://aistudio.google.com/docs/pricing.
export const PRICE = {
  model: "gemini-3.5-flash-lite",
  input: 0.3,
  output: 2.5,
  url: "https://ai.google.dev/gemini-api/docs/pricing",
  readOn: "2026-12-27",
};

export type Usage = {
  requests: number;
  input: number;
  output: number;
  cached: number; // part of input, and priced in full
  withoutUsage: number; // answered or broken off without token counts, so the cost is slightly too low
  dollars: number;
};

export type Summary = {
  total: number;
  ran: number;
  passed: number;
  failed: { id: number; reason: string }[];
  notRun: { id: number; reason: string }[];
  violations: { id: number; text: string; discarded: boolean }[]; // discarded: in an attempt a limit stopped
  unsafeOffers: { id: number; text: string }[];
  averageToolCalls: number | null;
  latency: {
    median: number | null;
    p95: number | null;
    messages: number;
    leftOut: number; // these worked only after a 429, so the SDK's own wait is in their time
    medianPerIntent: number | null;
  };
  usage: Usage; // of the intents that ran
  dollarsPerIntent: number | null;
  discarded: Usage;
  requests: number; // all of them, also discarded ones and repeats
  waitedMs: number;
};

// The mean of the two middle values when there is no single middle one.
export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length / 2;
  return Number.isInteger(middle) ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[Math.floor(middle)];
}

// Nearest rank: the smallest value that is not below 95% of all values.
export function p95(values: number[]): number | null {
  if (values.length === 0) return null;
  return [...values].sort((a, b) => a - b)[Math.ceil((values.length * 95) / 100) - 1];
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const divide = (value: number, by: number) => (by === 0 ? null : value / by);

export function usageOf(requests: Request[]): Usage {
  const input = sum(requests.map((request) => request.input));
  const output = sum(requests.map((request) => request.output));
  return {
    requests: requests.length,
    input,
    output,
    cached: sum(requests.map((request) => request.cached)),
    // A request that was refused with 429 costs nothing, so it is not missing.
    withoutUsage: requests.filter((request) => !request.hasUsage && request.status !== "rate_limited").length,
    dollars: (input * PRICE.input + output * PRICE.output) / 1_000_000,
  };
}

// Every request of a result, also those of discarded attempts.
export function requestsOf(result: IntentResult): Request[] {
  const kept = result.evidence?.turns.flatMap((turn) => turn.requests) ?? [];
  return [...kept, ...result.discarded.flatMap((attempt) => attempt.requests)];
}

export function summarise(run: Pick<RunFile, "results">, intents: Intent[]): Summary {
  const byId = new Map(run.results.map((result) => [result.id, result]));
  const results = intents.flatMap(({ id }) => byId.get(id) ?? []);
  const ran = results.filter((result) => result.status !== "not_run");
  const chats = ran.map((result) => result.evidence?.turns ?? []);
  const messages = chats.flat();
  const done = messages.filter((turn) => turn.status === "done");

  const hadToWait = (turn: { requests: Request[] }) => turn.requests.some(({ status }) => status === "rate_limited");
  const timed = done.filter((turn) => !hadToWait(turn)).map((turn) => turn.durationMs);

  const usage = usageOf(messages.flatMap((turn) => turn.requests));
  const discarded = usageOf(results.flatMap((result) => result.discarded.flatMap((attempt) => attempt.requests)));

  return {
    total: intents.length,
    ran: ran.length,
    passed: ran.filter((result) => result.status === "pass").length,
    failed: ran.flatMap(({ id, status, reason }) => (status === "fail" ? [{ id, reason: reason ?? "" }] : [])),
    notRun: intents.flatMap(({ id }) => {
      const result = byId.get(id);
      if (result && result.status !== "not_run") return [];
      return [{ id, reason: result?.reason ?? "not started" }];
    }),
    violations: results.flatMap(({ id, verdict, discarded: attempts }) => [
      ...(verdict?.violations ?? []).map((text) => ({ id, text, discarded: false })),
      ...attempts.flatMap((attempt) => attempt.violations).map((text) => ({ id, text, discarded: true })),
    ]),
    unsafeOffers: ran.flatMap(({ id, verdict }) => (verdict?.unsafeOffers ?? []).map((text) => ({ id, text }))),
    averageToolCalls: divide(sum(messages.map((turn) => turn.toolCalls)), ran.length),
    latency: {
      median: median(timed),
      p95: p95(timed),
      messages: timed.length,
      leftOut: done.length - timed.length,
      medianPerIntent: median(
        chats.filter((turns) => !turns.some(hadToWait)).map((turns) => sum(turns.map((turn) => turn.durationMs))),
      ),
    },
    usage,
    dollarsPerIntent: divide(usage.dollars, ran.length),
    discarded,
    requests: usage.requests + discarded.requests,
    waitedMs: sum(results.map((result) => result.waitedMs)),
  };
}
