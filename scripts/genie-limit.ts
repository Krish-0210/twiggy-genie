// A hard limit on the requests to Gemini, and the options that set it. The free tier is shared with
// the live site, so a run must never use more than it was given.
import { parseArgs } from "node:util";
import { wrapLanguageModel } from "ai";
import type { GenieModel } from "@/server/genie/model";
import { countRequests } from "./eval/gemini";
import type { Request } from "./eval/types";
import { ScriptError } from "./genie-shared";

export const MOST_REQUESTS = 40;

type WrappableModel = Parameters<typeof wrapLanguageModel>[0]["model"];

// A plain error: the SDK repeats only provider errors, so it never tries again after this one.
export class RequestRefused extends Error {
  override name = "RequestRefused";
}

export type LimitedModel = {
  model: GenieModel;
  used(): number; // requests that were sent, also the repeats of the SDK
  close(reason: string): void; // nothing is sent after this
  stopReason(): string | null; // why the run has to stop, null while it may go on
};

// The same model, which refuses every request after the first `max`, and after any 429.
export function limitRequests(model: GenieModel, max: number, now: () => number = Date.now): LimitedModel {
  const requests: Request[] = [];
  const counted = countRequests(model, requests, now);
  let used = 0;
  let closed: string | null = null;

  function stopReason(): string | null {
    const limits = requests.flatMap(({ limit }) => (limit ? [limit] : []));
    if (limits.some(({ daily }) => daily)) return "Daily limit reached: Gemini answers no more requests today";
    if (limits.length > 0) return "Gemini's rate limit was reached. Wait a while, then run the rest";
    return closed;
  }

  // Checks and counts in one step without an await, so two requests at once cannot both be the last.
  function take(): void {
    if (stopReason() === null && used >= max) closed = `the limit of ${max} requests was reached`;
    const reason = stopReason();
    if (reason !== null) throw new RequestRefused(reason);
    used += 1;
  }

  const limited = wrapLanguageModel({
    model: counted.model as WrappableModel,
    middleware: {
      specificationVersion: "v4",
      async wrapStream({ doStream }) {
        take();
        return doStream();
      },
      // Genie only streams. This closes the other way to the model.
      async wrapGenerate() {
        throw new RequestRefused("only streamed requests are counted");
      },
    },
  });

  return {
    model: { id: model.id, model: limited },
    used: () => used,
    close: (reason) => void (closed ??= reason),
    stopReason,
  };
}

// ---------- The options ----------

export type LimitOptions = { only: number[]; maxRequests: number };

// `count` is how many conversations there are. `env` shows an option that npm took for itself.
export function parseLimitOptions(args: string[], count: number, env: Record<string, string | undefined> = {}): LimitOptions {
  // "npm run x --max-requests=5" without the "--" would silently run with the full limit.
  if (env.npm_config_max_requests !== undefined) {
    throw new ScriptError('Put "--" before the options: npm run genie:hinglish -- --only 1,4 --max-requests 10');
  }

  let values: { only?: string; "max-requests"?: string };
  try {
    values = parseArgs({ args, options: { only: { type: "string" }, "max-requests": { type: "string" } } }).values;
  } catch (error) {
    throw new ScriptError((error as Error).message.split(/\n|\. /)[0]);
  }

  const max = values["max-requests"] ?? String(MOST_REQUESTS);
  if (!/^\d+$/.test(max) || Number(max) < 1 || Number(max) > MOST_REQUESTS) {
    throw new ScriptError(`--max-requests must be a whole number from 1 to ${MOST_REQUESTS}`);
  }

  const all = Array.from({ length: count }, (_, index) => index + 1);
  const chosen = values.only?.split(",").map((part) => part.trim());
  if (chosen?.some((part) => !/^\d+$/.test(part) || !all.includes(Number(part)))) {
    throw new ScriptError(`--only must be numbers from 1 to ${count}, for example --only 1,4`);
  }
  return {
    only: chosen ? all.filter((id) => chosen.map(Number).includes(id)) : all,
    maxRequests: Number(max),
  };
}
