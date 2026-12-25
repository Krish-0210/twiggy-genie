// A model that follows a script, so the agent can be tested without Gemini: free and always the
// same. Each step is one model call. A step can read the results of earlier tool calls, so it
// uses real ids, like a real model has to.
import { APICallError } from "ai";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import type { GenieModel } from "@/server/genie/model";
import type { ToolName } from "@/server/mcp/descriptions";

export type CallOptions = Parameters<MockLanguageModelV4["doStream"]>[0];
export type StreamResult = Awaited<ReturnType<MockLanguageModelV4["doStream"]>>;
type StreamPart = StreamResult["stream"] extends ReadableStream<infer Part> ? Part : never;
type FinishReason = Extract<StreamPart, { type: "finish" }>["finishReason"]["unified"];

export type FakePart =
  | { text: string }
  | { tool: ToolName; args?: unknown }
  | { reasoning: string }
  | { finish: FinishReason } // instead of the normal reason
  | { breakWith: unknown } // the stream ends with this error
  | { failWith: unknown } // the request itself fails: nothing is streamed
  | { hang: "request" | "stream" }; // no answer at all, or no more parts

// What a step can look at.
export type Seen = {
  // The last result of this tool in the conversation: an object, or the text of a refusal.
  result<T = unknown>(tool: ToolName): T;
};

export type FakeStep = FakePart[] | ((seen: Seen) => FakePart[]);

// How fast an answer is streamed: the wait before it starts, and before every next piece.
export type Pace = { firstMs: number; eachMs: number };

export const TOKENS_PER_CALL = { input: 100, output: 10 };

// `calls` has what the agent sent, one entry for each request.
export function fakeModel(id: string, steps: FakeStep[]): GenieModel & { calls: CallOptions[] } {
  let callNumber = 0;
  const model = new MockLanguageModelV4({
    modelId: id,
    doStream: async (options) => {
      const step = steps[callNumber];
      callNumber += 1;
      if (!step) throw new Error(`The script of ${id} has no step ${callNumber}`);
      const parts = typeof step === "function" ? step(seenIn(options)) : step;
      return play(parts, `${id}-${callNumber}`, options.abortSignal);
    },
  });
  return { id, model, calls: model.doStreamCalls };
}

function seenIn(options: CallOptions): Seen {
  return {
    result<T>(tool: ToolName): T {
      const results = options.prompt.flatMap((message) =>
        message.role === "tool"
          ? message.content.filter((part) => part.type === "tool-result" && part.toolName === tool)
          : [],
      );
      const last = results.at(-1);
      if (last?.type !== "tool-result" || !("value" in last.output)) throw new Error(`No result of ${tool} yet`);
      return last.output.value as T;
    },
  };
}

// Turns the parts into the answer of a model. Without a pace there are no delays, so a script also
// runs while a test holds the timers. With one, text comes word by word.
export function play(
  parts: FakePart[],
  callId: string,
  signal: AbortSignal | undefined,
  pace?: Pace,
): Promise<StreamResult> {
  const chunks: StreamPart[] = [{ type: "stream-start", warnings: [] }];
  let reason: FinishReason = "stop";
  let finishes = true;

  for (const [index, part] of parts.entries()) {
    const id = `${callId}-${index}`;
    if ("failWith" in part) return Promise.reject(part.failWith);
    if ("hang" in part) {
      if (part.hang === "request") return new Promise((_resolve, reject) => onAbort(signal, reject));
      finishes = false;
    } else if ("breakWith" in part) {
      chunks.push({ type: "error", error: part.breakWith });
      finishes = false;
    } else if ("text" in part) {
      const deltas = pace ? part.text.split(/(?<=\s)/) : [part.text];
      chunks.push(
        { type: "text-start", id },
        ...deltas.map((delta) => ({ type: "text-delta" as const, id, delta })),
        { type: "text-end", id },
      );
    } else if ("reasoning" in part) {
      chunks.push(
        { type: "reasoning-start", id },
        { type: "reasoning-delta", id, delta: part.reasoning },
        { type: "reasoning-end", id },
      );
    } else if ("tool" in part) {
      chunks.push({ type: "tool-call", toolCallId: id, toolName: part.tool, input: JSON.stringify(part.args ?? {}) });
      reason = "tool-calls";
    } else {
      reason = part.finish;
    }
  }

  if (finishes) {
    const { input, output } = TOKENS_PER_CALL;
    chunks.push({
      type: "finish",
      finishReason: { unified: reason, raw: undefined },
      usage: {
        inputTokens: { total: input, noCache: input, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: output, text: output, reasoning: 0 },
      },
    });
  }

  const normalStream = () =>
    simulateReadableStream({
      chunks,
      initialDelayInMs: pace?.firstMs ?? null,
      chunkDelayInMs: pace?.eachMs ?? null,
    });
  const hangs = parts.some((part) => "hang" in part);
  return Promise.resolve({ stream: hangs ? endlessStream(chunks, signal) : normalStream() });
}

// Sends the chunks, then nothing until the request is aborted.
function endlessStream(chunks: StreamPart[], signal: AbortSignal | undefined): ReadableStream<StreamPart> {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      onAbort(signal, (reason) => controller.error(reason));
    },
  });
}

function onAbort(signal: AbortSignal | undefined, callback: (reason: unknown) => void): void {
  signal?.addEventListener("abort", () => callback(signal.reason), { once: true });
}

// A provider error. The SDK waits before its one retry, as long as "retry-after-ms" says.
export function providerError(statusCode?: number, message = "provider says no", retryAfterMs = "1"): APICallError {
  return new APICallError({
    message,
    url: "https://provider.example",
    requestBodyValues: { secret: "request data" },
    statusCode,
    responseHeaders: { "retry-after-ms": retryAfterMs },
    isRetryable: statusCode === undefined || statusCode === 429 || statusCode >= 500,
  });
}
