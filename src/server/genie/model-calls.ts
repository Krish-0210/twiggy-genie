// Times every request to a model, also the ones the SDK repeats by itself. So a slow answer can
// always be explained from the log: which model, how long until its first output, and how it ended.
import { type LanguageModel, wrapLanguageModel } from "ai";
import { describeError } from "./errors";
import type { GenieModel } from "./model";

export type ModelCall = {
  model: string;
  firstOutputMs: number | null; // null: it never started to answer
  totalMs: number;
  error: string | null; // a name and a status, never the provider's text
};

type WrappableModel = Parameters<typeof wrapLanguageModel>[0]["model"];

// The parts of a provider's stream that show it has started to answer.
const OUTPUT_PARTS = ["text-delta", "reasoning-delta", "tool-input-delta", "tool-call", "finish"];

export function formatModelCall({ model, firstOutputMs, totalMs, error }: ModelCall): string {
  const first = firstOutputMs === null ? "no output" : `first output after ${firstOutputMs} ms`;
  return `Genie model call: ${model}, ${first}, ended after ${totalMs} ms, ${error ?? "ok"}`;
}

// The same model, but onEnd is called once for each request, when it has ended. `cause` is the
// raw error of a failed one.
export function timeModelCalls(
  { id, model }: GenieModel,
  now: () => Date,
  onEnd: (call: ModelCall, cause: unknown) => void,
): LanguageModel {
  return wrapLanguageModel({
    model: model as WrappableModel,
    middleware: {
      specificationVersion: "v4",
      async wrapStream({ doStream, params }) {
        const startedAt = now().getTime();
        let firstOutputMs: number | null = null;
        let ended = false;

        function end(cause: unknown): void {
          if (ended) return;
          ended = true;
          const error = cause === null ? null : describeError(cause);
          onEnd({ model: id, firstOutputMs, totalMs: now().getTime() - startedAt, error }, cause);
        }

        // One of our time limits, or the end of the turn.
        params.abortSignal?.addEventListener("abort", () => end(params.abortSignal?.reason), { once: true });

        try {
          const result = await doStream();
          const watch = new TransformStream({
            transform(part, controller) {
              if (OUTPUT_PARTS.includes(part.type)) firstOutputMs ??= now().getTime() - startedAt;
              if (part.type === "error") end(part.error);
              if (part.type === "finish") end(null);
              controller.enqueue(part);
            },
            flush: () => end(null),
          });
          return { ...result, stream: result.stream.pipeThrough(watch) };
        } catch (cause) {
          end(cause);
          throw cause;
        }
      },
    },
  });
}
