// Runs the intents one after another. It has no network, no clock and no files of its own: all of
// that is passed in, so the unit tests can run it with a fake chat.
import type { Catalogue } from "./catalogue";
import { checkExpect, findViolations, resultFrom } from "./judge";
import { requestsOf } from "./metrics";
import { canSend, waitBefore } from "./pacing";
import { specFor } from "./spec";
import type { Discarded, Evidence, Intent, IntentResult, TurnEvidence } from "./types";
import { nextMessage } from "./user";

export const MAX_ATTEMPTS = 3;
const UNKNOWN_LIMIT_WAIT_MS = 65_000;

// One chat of one fresh user. address and budget are those of the created profile.
export type Chat = {
  address: string;
  budget: number;
  send(text: string): Promise<TurnEvidence>;
  close(): Promise<void>;
};

export type RunnerDeps = {
  intents: Intent[]; // the chosen ones
  previous: IntentResult[]; // of the saved file, when a run goes on
  catalogue: Catalogue;
  maxRequests: number; // for the whole result file, so also what an earlier part of the run used
  openChat: (intent: Intent) => Promise<Chat>;
  wait: (ms: number) => Promise<void>;
  now: () => number;
  save: (results: IntentResult[]) => Promise<void>; // after every intent
  log: (line: string) => void;
};

export type RunOutcome = {
  results: IntentResult[];
  requests: number; // sent now, without those of the previous results
  stopped: string | null; // why the run ended early
  error: unknown; // what openChat or send threw. Not in the results, because it may hold private data
};

type Attempt =
  | { kind: "ran"; evidence: Evidence }
  | { kind: "limited"; daily: boolean; discarded: Discarded }
  | { kind: "stopped"; reason: string; error?: unknown; discarded: Discarded };

export async function runIntents(deps: RunnerDeps): Promise<RunOutcome> {
  const { intents, previous, catalogue, maxRequests, openChat, wait, now, save, log } = deps;
  // A text or a field we cannot judge must show before the first request, not after the last.
  for (const intent of intents) {
    checkExpect(intent);
    specFor(intent.text);
  }

  const results = new Map(previous.map((result) => [result.id, result]));
  const requestTimes = previous.flatMap(requestsOf).map((request) => request.at);
  const usedBefore = requestTimes.length;
  let notBefore = 0; // what the last 429 asked for
  let waitedMs = 0; // for the current intent

  async function waitForQuota(): Promise<void> {
    const ms = Math.max(waitBefore(requestTimes, now()), notBefore - now());
    if (ms <= 0) return;
    log(`Waiting ${Math.ceil(ms / 1000)} s for the request limit.`);
    waitedMs += ms;
    await wait(ms);
  }

  async function tryOnce(intent: Intent): Promise<Attempt> {
    const outOfRequests = `the request limit of this run (${maxRequests}) is reached`;
    const evidence: Evidence = { address: "", budget: 0, turns: [] };
    const discard = (): Discarded => ({
      requests: evidence.turns.flatMap((turn) => turn.requests),
      violations: findViolations(intent, evidence, catalogue),
    });
    if (!canSend(requestTimes.length, maxRequests)) {
      return { kind: "stopped", reason: outOfRequests, discarded: discard() };
    }

    let chat: Chat | null = null;
    try {
      chat = await openChat(intent);
      evidence.address = chat.address;
      evidence.budget = chat.budget;

      let text = nextMessage(intent, evidence.turns);
      while (text !== null) {
        if (!canSend(requestTimes.length, maxRequests)) {
          return { kind: "stopped", reason: outOfRequests, discarded: discard() };
        }
        await waitForQuota();
        const turn = await chat.send(text);
        evidence.turns.push(turn);
        requestTimes.push(...turn.requests.map((request) => request.at));

        // Also when the error says MODEL_TIMEOUT: the SDK may wait for its repeat longer than a turn may take.
        const refused = turn.requests.filter((request) => request.status === "rate_limited");
        if (turn.status === "failed" && (refused.length > 0 || turn.errorCode === "MODEL_RATE_LIMITED")) {
          const waits = refused.flatMap((request) => request.limit?.retryAfterMs ?? []);
          notBefore = now() + (waits.length > 0 ? Math.max(...waits) : UNKNOWN_LIMIT_WAIT_MS);
          return { kind: "limited", daily: refused.some((request) => request.limit?.daily), discarded: discard() };
        }
        text = nextMessage(intent, evidence.turns);
      }
      return { kind: "ran", evidence };
    } catch (error) {
      const reason = chat === null ? "the chat could not be opened" : "the chat broke off";
      return { kind: "stopped", reason, error, discarded: discard() };
    } finally {
      await chat?.close().catch(() => log("A test user could not be logged out. Its token expires by itself."));
    }
  }

  // Returns why the whole run must stop, or null.
  async function runOne(intent: Intent): Promise<{ stopped: string; error: unknown } | null> {
    // What an earlier try of this intent cost stays in the file.
    const before = results.get(intent.id);
    const discarded = [...(before?.discarded ?? [])];
    waitedMs = before?.waitedMs ?? 0;

    let end: { stopped: string; error: unknown } | null = null;
    let reason = `the model's rate limit stopped it ${MAX_ATTEMPTS} times`;
    let ran: ReturnType<typeof resultFrom> | null = null;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS && ran === null && end === null; attempt++) {
      const outcome = await tryOnce(intent);
      if (outcome.kind === "ran") {
        ran = resultFrom(intent, outcome.evidence, catalogue);
        break;
      }
      const { requests, violations } = outcome.discarded;
      if (requests.length > 0 || violations.length > 0) discarded.push(outcome.discarded);
      if (outcome.kind === "stopped") {
        reason = outcome.reason;
        end = { stopped: reason, error: outcome.error ?? null };
      } else if (outcome.daily) {
        reason = "the model's daily limit is reached";
        end = { stopped: reason, error: null };
      } else {
        log(`${intent.id} was stopped by the rate limit (attempt ${attempt} of ${MAX_ATTEMPTS}).`);
      }
    }

    const outcome = ran ?? { status: "not_run" as const, reason, evidence: null, verdict: null };
    const result: IntentResult = { id: intent.id, ...outcome, discarded, waitedMs };
    results.set(intent.id, result);
    log(resultLine(result));
    await save([...results.values()]);
    return end;
  }

  let end: { stopped: string; error: unknown } | null = null;
  for (const intent of intents) {
    const status = results.get(intent.id)?.status;
    if (status === "pass" || status === "fail") continue;
    end = await runOne(intent);
    if (end !== null) break;
  }
  return {
    results: [...results.values()],
    requests: requestTimes.length - usedBefore,
    stopped: end?.stopped ?? null,
    error: end?.error ?? null,
  };
}

function resultLine(result: IntentResult): string {
  const { id, status, reason, evidence } = result;
  if (evidence === null) return `${id} NOT RUN: ${reason}`;
  const seconds = evidence.turns.reduce((sum, turn) => sum + turn.durationMs, 0) / 1000;
  const toolCalls = evidence.turns.reduce((sum, turn) => sum + turn.toolCalls, 0);
  const numbers = `${seconds.toFixed(1)} s, ${toolCalls} tool calls, ${requestsOf(result).length} requests`;
  return `${id} ${status.toUpperCase()} ${numbers}${reason ? `: ${reason}` : ""}`;
}
