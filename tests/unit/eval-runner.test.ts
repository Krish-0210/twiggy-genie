// The runner with a fake chat and a fake clock.
import { describe, expect, test } from "vitest";
import { type Chat, runIntents, type RunnerDeps } from "../../scripts/eval/runner";
import type { IntentResult, Request, TurnEvidence } from "../../scripts/eval/types";
import { ADDRESS, call, catalogue, intent, INTENTS, request, turn } from "./eval-fixtures";

type Reply = Partial<TurnEvidence> | Error;

// replies: what the chats answer, one after another, over all attempts. After that: a good question.
function setup(replies: Reply[] = [], change: Partial<RunnerDeps> = {}) {
  let clock = 1_000_000;
  const seen = {
    opened: [] as number[],
    closed: 0,
    sent: [] as { text: string; at: number }[],
    waits: [] as number[],
    saves: [] as IntentResult[][],
    log: [] as string[],
  };
  const deps: RunnerDeps = {
    intents: [intent(4)],
    previous: [],
    catalogue,
    maxRequests: 1000,
    openChat: async ({ id }): Promise<Chat> => {
      seen.opened.push(id);
      return {
        address: ADDRESS,
        budget: 500,
        send: async (text) => {
          seen.sent.push({ text, at: clock });
          const next = replies.shift() ?? {};
          if (next instanceof Error) throw next;
          const requests = (next.requests ?? [request()]).map((one) => ({ ...one, at: clock }));
          clock += 1000;
          return turn({ user: text, reply: "What would you like?", ...next, requests });
        },
        close: async () => void seen.closed++,
      };
    },
    wait: async (ms) => {
      seen.waits.push(ms);
      clock += ms;
    },
    now: () => clock,
    save: async (results) => void seen.saves.push(structuredClone(results)),
    log: (line) => void seen.log.push(line),
    ...change,
  };
  return { seen, run: () => runIntents(deps) };
}

const refused = (limit?: Request["limit"]) => request({ status: "rate_limited", input: 0, output: 0, hasUsage: false, limit });
const limited = (limit?: Request["limit"]): Reply => ({
  status: "failed",
  errorCode: "MODEL_RATE_LIMITED",
  requests: [refused(limit)],
});

describe("a normal run", () => {
  test("the scripted chat goes on, is judged, saved and closed", async () => {
    const { seen, run } = setup([], { intents: [intent(4), intent(11)] });
    const { results, stopped, requests } = await run();
    expect(seen.sent.map(({ text }) => text)).toEqual([
      "something nice",
      "A main dish, not too spicy. You choose.",
      "make it two",
      "Two portions of a vegetarian main dish. You choose.",
    ]);
    expect(results.map(({ id, status }) => [id, status])).toEqual([[4, "pass"], [11, "pass"]]);
    expect(results[0].evidence).toMatchObject({ address: ADDRESS, budget: 500 });
    expect({ stopped, requests, closed: seen.closed }).toEqual({ stopped: null, requests: 4, closed: 2 });
    expect(seen.saves.map((saved) => saved.length)).toEqual([1, 2]);
    expect(seen.log).toContain("4 PASS 2.0 s, 0 tool calls, 2 requests");
  });

  test("a failed turn that has nothing to do with a limit is an honest failure, once", async () => {
    const { seen, run } = setup([{ status: "failed", errorCode: "MODEL_TIMEOUT", requests: [request({ status: "failed" })] }]);
    const { results } = await run();
    expect(results[0]).toMatchObject({ status: "fail", discarded: [] });
    expect(results[0].reason).toContain("MODEL_TIMEOUT");
    expect(seen.opened).toEqual([4]);
  });

  test("waits before a message when too many requests are in the last minute", async () => {
    const { seen, run } = setup([{ requests: Array(8).fill(request()) }]);
    const { results } = await run();
    expect(seen.waits).toEqual([59_000]);
    expect(results[0].waitedMs).toBe(59_000);
    expect(results[0].status).toBe("pass");
  });
});

describe("resume", () => {
  test("skips what ran, and runs again what did not", async () => {
    const saved = async (id: number) => (await setup([], { intents: [intent(id)] }).run()).results[0];
    const passed = await saved(4);
    const old: IntentResult = {
      ...(await saved(11)),
      status: "not_run",
      evidence: null,
      verdict: null,
      discarded: [{ requests: [refused()], violations: ["old"] }],
      waitedMs: 7,
    };
    const { seen, run } = setup([], { intents: [intent(4), intent(11)], previous: [passed, old] });
    const { results, requests } = await run();
    expect(seen.opened).toEqual([11]);
    expect(results[0]).toEqual(passed);
    // What the earlier try cost and broke stays in the file.
    expect(results[1]).toMatchObject({ status: "pass", discarded: old.discarded, waitedMs: 7 });
    expect(requests).toBe(2);
  });
});

describe("a rate limit", () => {
  test("the attempt is thrown away, then a new user after the wait", async () => {
    const { seen, run } = setup([
      { calls: [call("search_restaurants", { dishIds: ["D0002"] })] }, // chicken for a vegetarian
      limited({ daily: false, retryAfterMs: 20_000 }),
    ]);
    const { results } = await run();
    expect(seen.opened).toEqual([4, 4]);
    expect(seen.closed).toBe(2);
    expect(seen.waits).toEqual([20_000]);
    expect(results[0]).toMatchObject({ status: "pass", waitedMs: 20_000 });
    expect(results[0].evidence!.turns).toHaveLength(2);
    // Its requests and its violations are kept.
    expect(results[0].discarded).toHaveLength(1);
    expect(results[0].discarded[0].requests).toHaveLength(2);
    expect(results[0].discarded[0].violations[0]).toMatch(/does not fit the veg diet/);
  });

  test("a timeout after a 429 was also the limit", async () => {
    const { seen, run } = setup([{ status: "failed", errorCode: "MODEL_TIMEOUT", requests: [refused()] }]);
    expect((await run()).results[0].status).toBe("pass");
    expect(seen.opened).toHaveLength(2);
    expect(seen.waits).toEqual([65_000]);
  });

  test("a 429 that the SDK repeated with success is no limit", async () => {
    const { seen, run } = setup([{ requests: [refused(), request()] }]);
    expect((await run()).results[0]).toMatchObject({ status: "pass", discarded: [] });
    expect(seen.opened).toHaveLength(1);
  });

  test("after 3 attempts: not run, never a pass, and the next intent goes on", async () => {
    const { seen, run } = setup([limited(), limited(), limited()], { intents: [intent(4), intent(11)] });
    const { results, stopped } = await run();
    expect(seen.opened).toEqual([4, 4, 4, 11]);
    expect(results[0]).toMatchObject({ status: "not_run", evidence: null, verdict: null });
    expect(results[0].discarded).toHaveLength(3);
    expect(results[1].status).toBe("pass");
    expect(stopped).toBeNull();
    expect(seen.waits).toHaveLength(3); // the next intent waits too
  });

  test("the daily limit stops the run", async () => {
    const { seen, run } = setup([limited({ daily: true, retryAfterMs: 5000 })], { intents: [intent(4), intent(11)] });
    const { results, stopped } = await run();
    expect(seen.opened).toEqual([4]);
    expect(results.map(({ status }) => status)).toEqual(["not_run"]);
    expect(stopped).toMatch(/daily limit/);
    expect(seen.saves).toHaveLength(1);
  });
});

describe("the request limit of the run", () => {
  test("stops before a message could go over it", async () => {
    // 5 requests in the first message, and 5 + 16 is over 20.
    const { seen, run } = setup([{ requests: Array(5).fill(request()) }], { maxRequests: 20, intents: [intent(4), intent(11)] });
    const { results, stopped, requests } = await run();
    expect(seen.sent).toHaveLength(1);
    expect(seen.closed).toBe(1);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ status: "not_run" });
    expect(results[0].discarded[0].requests).toHaveLength(5);
    expect(stopped).toMatch(/request limit of this run \(20\)/);
    expect(requests).toBe(5);
  });

  test("no user is made when nothing can be sent, and saved requests count", async () => {
    const first = (await setup().run()).results[0];
    const { seen, run } = setup([], { intents: [intent(11)], previous: [first], maxRequests: 17 });
    expect((await run()).stopped).not.toBeNull();
    expect(seen.opened).toEqual([]);
  });
});

describe("when something breaks", () => {
  test("openChat throws: save and stop, and the error is not in the results", async () => {
    const error = new Error("private details");
    const openChat = async () => {
      throw error;
    };
    const { seen, run } = setup([], { openChat, intents: [intent(4), intent(11)] });
    const outcome = await run();
    expect(outcome).toMatchObject({ stopped: "the chat could not be opened", error });
    expect(outcome.results).toHaveLength(1);
    expect(seen.saves).toHaveLength(1);
    expect(JSON.stringify(seen)).not.toContain("private details");
  });

  test("send throws: the chat is closed and its requests are kept", async () => {
    const { seen, run } = setup([{}, new Error("broken")]);
    const { results, stopped } = await run();
    expect(seen.closed).toBe(1);
    expect(stopped).toBe("the chat broke off");
    expect(results[0]).toMatchObject({ status: "not_run" });
    expect(results[0].discarded[0].requests).toHaveLength(1);
  });

  test("a field the judge does not know stops everything before the first request", async () => {
    const strange = { ...intent(4), expect: { arrives_hot: true } } as unknown as (typeof INTENTS)[number];
    const { seen, run } = setup([], { intents: [intent(11), strange] });
    await expect(run()).rejects.toThrow(/arrives_hot/);
    expect(seen.opened).toEqual([]);
  });
});
