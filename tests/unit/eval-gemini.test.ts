// Counting the requests: with a fake model, and with the real provider and a stubbed fetch.
import { streamText } from "ai";
import { afterEach, expect, test, vi } from "vitest";
import { runTurn } from "@/server/genie/agent";
import { EMPTY_GATE } from "@/server/genie/gate";
import { createGeminiModel, type GenieModel } from "@/server/genie/model";
import { countRequests } from "../../scripts/eval/gemini";
import type { Request } from "../../scripts/eval/types";
import { fakeMcp } from "../genie/fake-mcp";
import { fakeModel, providerError } from "../genie/fake-model";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function counted(model: GenieModel) {
  const requests: Request[] = [];
  let clock = 0;
  return { requests, model: countRequests(model, requests, () => ++clock) };
}

// With the real agent, because it wraps the model once more.
const turn = (model: GenieModel) =>
  runTurn({
    model,
    fallbackModel: null,
    openMcp: async () => fakeMcp(),
    now: () => new Date(),
    profile: { diet: "veg", allergens: [], city: "Pune", address: { line: "1 Test Road" }, default_budget: 500 },
    turn: 1,
    userText: "hi",
    history: [],
    gate: EMPTY_GATE,
    saveGate: async () => undefined,
    emit: () => undefined,
  });

test("a 429 and then an answer are two requests", async () => {
  const { requests, model } = counted(fakeModel("fake", [[{ failWith: providerError(429) }], [{ text: "Hello." }]]));
  expect(model.id).toBe("fake");
  expect(await turn(model)).toMatchObject({ status: "done", reply: "Hello." });
  expect(requests).toEqual([
    { at: 1, status: "rate_limited", input: 0, output: 0, cached: 0, hasUsage: false, limit: { daily: false, retryAfterMs: 65_000 } },
    { at: 2, status: "ok", input: 100, output: 10, cached: 0, hasUsage: true },
  ]);
  expect(JSON.stringify(requests)).not.toMatch(/provider|secret/);
});

test("every step is one request", async () => {
  const { requests, model } = counted(fakeModel("fake", [[{ tool: "view_cart" }], [{ text: "It is empty." }]]));
  await turn(model);
  expect(requests.map(({ status }) => status)).toEqual(["ok", "ok"]);
});

test("a stream that breaks, and another error, are failed", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const broken = counted(fakeModel("fake", [[{ text: "Hel" }, { breakWith: new Error("gone") }]]));
  await turn(broken.model);
  expect(broken.requests).toMatchObject([{ status: "failed", hasUsage: false }]);

  const refused = counted(fakeModel("fake", [[{ failWith: providerError(400) }]]));
  await turn(refused.model);
  expect(refused.requests).toMatchObject([{ status: "failed" }]);
  expect(refused.requests[0]).not.toHaveProperty("limit");
});

test("a request that never answers is counted too", async () => {
  const { requests, model } = counted(fakeModel("fake", [[{ hang: "request" }]]));
  const stop = new AbortController();
  const result = streamText({ model: model.model, prompt: "hi", abortSignal: stop.signal, maxRetries: 0, onError: () => undefined });
  const reading = result.consumeStream();
  await vi.waitFor(() => expect(requests).toHaveLength(1));
  stop.abort();
  await reading;
  expect(requests).toMatchObject([{ status: "failed", hasUsage: false }]);
});

// ---------- The real provider ----------

function gemini(...answers: Response[]) {
  vi.stubGlobal("fetch", async () => answers.shift());
  return counted(createGeminiModel({ apiKey: "not-a-real-key", model: "gemini-3.5-flash-lite" }));
}

const streamOf = (chunk: unknown) =>
  new Response(`data: ${JSON.stringify(chunk)}\n\n`, { headers: { "Content-Type": "text/event-stream" } });

test("thinking tokens are in the output, and cached ones in the input", async () => {
  const { requests, model } = gemini(
    streamOf({
      candidates: [{ content: { role: "model", parts: [{ text: "Hello." }] }, finishReason: "STOP" }],
      usageMetadata: { promptTokenCount: 1000, cachedContentTokenCount: 600, candidatesTokenCount: 20, thoughtsTokenCount: 30 },
    }),
  );
  await turn(model);
  expect(requests).toMatchObject([{ status: "ok", input: 1000, cached: 600, output: 50, hasUsage: true }]);
});

test("an answer without token counts says so", async () => {
  const { requests, model } = gemini(
    streamOf({ candidates: [{ content: { role: "model", parts: [{ text: "Hello." }] }, finishReason: "STOP" }] }),
  );
  await turn(model);
  expect(requests).toMatchObject([{ status: "ok", input: 0, hasUsage: false }]);
});

const DAILY = {
  code: 429,
  status: "RESOURCE_EXHAUSTED",
  message: "quota",
  details: [
    { "@type": "QuotaFailure", violations: [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }] },
    { "@type": "RetryInfo", retryDelay: "34s" },
  ],
};

test("a 429 from Google is read, as an answer and inside a stream", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const limit = { daily: true, retryAfterMs: 35_000 };
  const refused = () => new Response(JSON.stringify({ error: DAILY }), { status: 429 });

  const asAnswer = gemini(refused());
  const options = { prompt: "hi", maxRetries: 0, onError: () => undefined };
  await streamText({ model: asAnswer.model.model, ...options }).consumeStream();
  expect(asAnswer.requests).toMatchObject([{ status: "rate_limited", limit }]);

  const inStream = gemini(streamOf({ error: DAILY }));
  await streamText({ model: inStream.model.model, ...options }).consumeStream();
  expect(inStream.requests).toMatchObject([{ status: "rate_limited", limit }]);
});
