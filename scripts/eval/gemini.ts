// Counts every request to the model, also the ones the SDK repeats by itself, with its tokens.
import { APICallError, wrapLanguageModel } from "ai";
import type { GenieModel } from "@/server/genie/model";
import { read429 } from "./pacing";
import type { RateLimit, Request } from "./types";

type WrappableModel = Parameters<typeof wrapLanguageModel>[0]["model"];

// The same model. Each request is added to `requests` when it starts and completed when it ends, so
// one that never ends is counted too.
export function countRequests({ id, model }: GenieModel, requests: Request[], now: () => number): GenieModel {
  const counted = wrapLanguageModel({
    model: model as WrappableModel,
    middleware: {
      specificationVersion: "v4",
      async wrapStream({ doStream }) {
        // Failed until its last part is here: a time limit just stops the reading.
        const request: Request = { at: now(), status: "failed", input: 0, output: 0, cached: 0, hasUsage: false };
        requests.push(request);
        let broken = false;

        function fail(error: unknown): void {
          broken = true;
          const limit = limitOf(error);
          if (limit) Object.assign(request, { status: "rate_limited", limit });
        }

        try {
          const result = await doStream();
          const watch: typeof result.stream = result.stream.pipeThrough(
            new TransformStream({
              transform(part, controller) {
                if (part.type === "error") fail(part.error);
                if (part.type === "finish") {
                  const { inputTokens, outputTokens } = part.usage;
                  request.input = inputTokens.total ?? 0; // with the cached ones
                  request.output = outputTokens.total ?? 0; // with the thinking ones
                  request.cached = inputTokens.cacheRead ?? 0;
                  request.hasUsage = inputTokens.total !== undefined && outputTokens.total !== undefined;
                  const cutOff = ["error", "interrupted"].includes(part.finishReason.unified);
                  if (!broken && !cutOff) request.status = "ok";
                }
                controller.enqueue(part);
              },
            }),
          );
          return { ...result, stream: watch };
        } catch (error) {
          fail(error);
          throw error;
        }
      },
    },
  });
  return { id, model: counted };
}

// What a 429 says about the limit, null for any other error. Nothing else of the answer is kept,
// because it can contain request data.
function limitOf(error: unknown): RateLimit | null {
  if (APICallError.isInstance(error)) {
    return error.statusCode === 429 ? read429(error.responseBody, error.responseHeaders) : null;
  }
  // Inside a stream the provider gives a plain object. The SDK makes an error of it only later.
  const { statusCode, data } = (error ?? {}) as { statusCode?: unknown; data?: unknown };
  return statusCode === 429 ? read429(JSON.stringify(data), undefined) : null;
}
