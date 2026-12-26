// One user turn: connect to /mcp, ask the model, let it use the guarded tools, and report how it
// ended. It saves nothing but the gate state (through saveGate), and it never throws: every
// failure becomes part of the outcome. conversation.ts does the rest.
import { isStepCount, type ModelMessage, streamText } from "ai";
import type { AppError } from "@/server/errors";
import type { ToolName } from "@/server/mcp/descriptions";
import { canUseFallback, describeError, FIRST_OUTPUT_LIMIT, genieError, timeoutError, toGenieError } from "./errors";
import type { Emit, GenieEvent } from "./events";
import { endTurn, type GateState } from "./gate";
import { FALLBACK_AFTER_MS, FIRST_OUTPUT_TIMEOUT_MS, MAX_STEPS_PER_MESSAGE, TURN_TIMEOUT_MS } from "./limits";
import type { McpConnection } from "./mcp";
import type { GenieModel } from "./model";
import { type ModelCall, timeModelCalls } from "./model-calls";
import { buildInstructions, type GenieProfile } from "./prompt";
import { createGuardedTools, type GuardedTools } from "./tools";

export type TurnInput = {
  model: GenieModel;
  fallbackModel: GenieModel | null;
  openMcp: () => Promise<McpConnection>; // already knows the address and the user's token
  now: () => Date;
  profile: GenieProfile;
  turn: number;
  userText: string;
  history: ModelMessage[]; // earlier turns
  gate: GateState;
  saveGate: (state: GateState) => Promise<void>;
  emit: Emit;
  logModelCall?: (call: ModelCall) => void; // the time of every request to a model
};

export type TurnOutcome = {
  status: "done" | "failed";
  reply: string; // all text that was sent to the user, also when the turn failed later
  messages: ModelMessage[]; // this turn, as the model will see it in later turns
  gate: GateState;
  error: AppError | null;
  changes: Changes;
  model: string | null; // the id of the model that answered
  toolCalls: number;
  inputTokens: number;
  outputTokens: number;
};

// These parts of the stream show that the model has started to answer.
const OUTPUT_PARTS = ["text-delta", "reasoning-delta", "tool-input-delta", "tool-call", "finish-step"];

export async function runTurn(input: TurnInput): Promise<TurnOutcome> {
  const startedAt = input.now().getTime();
  let gate = input.gate;
  let reply = "";
  let answeredBy: string | null = null;
  let toolCalls = 0;
  const succeeded: ToolName[] = [];
  let inputTokens = 0;
  let outputTokens = 0;

  // Passes tool events on, and remembers what was done.
  function emitToolEvent(event: GenieEvent): void {
    if (event.type === "tool_started") toolCalls += 1;
    if (event.type === "tool_finished" && event.ok) succeeded.push(event.tool);
    input.emit(event);
  }

  // Gives `run` the guarded tools. Afterwards it always waits for a call that is still running,
  // so the gate state is final and the connection can be closed.
  async function withTools<T>(connection: McpConnection, run: (guarded: GuardedTools) => Promise<T>): Promise<T> {
    const { turn, userText, saveGate, now } = input;
    const guarded = createGuardedTools({ connection, gate, turn, userText, saveGate, emit: emitToolEvent, now });
    try {
      return await run(guarded);
    } finally {
      await guarded.stop();
      gate = guarded.gate();
    }
  }

  // Runs the model with its tools until it has finished its reply. Returns the new messages.
  // hasFallback: another model is ready, so do not wait long for the first call of this one.
  async function askModel(
    model: GenieModel,
    guarded: GuardedTools,
    instructions: string,
    hasFallback: boolean,
  ): Promise<ModelMessage[]> {
    const controller = new AbortController();
    const abortAfter = (limit: string, ms: number) =>
      setTimeout(() => controller.abort(timeoutError(limit, ms)), ms);

    const turnTimer = abortAfter("Turn", startedAt + TURN_TIMEOUT_MS - input.now().getTime());
    // Our own timer, because the SDK's firstChunkMs starts only when the provider has answered
    // the request, so it would miss a provider that does not answer at all.
    let firstOutputTimer: NodeJS.Timeout | undefined;
    let steps = 0;
    let modelCalls = 0;

    const timedModel = timeModelCalls(model, input.now, (call, cause) => {
      modelCalls += 1;
      input.logModelCall?.(call);
      // The SDK would now wait before its retry: 2 seconds, or as long as the provider asks for.
      // The fallback model can answer in that time, so end this attempt with the real error.
      if (hasFallback && modelCalls === 1 && call.firstOutputMs === null && cause !== null) controller.abort(cause);
    });

    try {
      const result = streamText({
        model: timedModel,
        instructions,
        messages: [...input.history, { role: "user", content: input.userText }],
        reasoning: "low",
        tools: guarded.tools,
        toolCallConcurrency: 1,
        // After a failed save the turn must end. The SDK would tell the model and continue.
        stopWhen: [isStepCount(MAX_STEPS_PER_MESSAGE), () => guarded.failure() !== null],
        // Repeats only a request that gave no output yet, and never the first one when there is a
        // fallback (see above). The wait counts towards the first output limit. streamRetries is left out, so a stream
        // that breaks later is never repeated.
        maxRetries: 1,
        abortSignal: controller.signal,
        onStepStart: () => {
          steps += 1;
          const ms = hasFallback && steps === 1 ? FALLBACK_AFTER_MS : FIRST_OUTPUT_TIMEOUT_MS;
          firstOutputTimer = abortAfter(FIRST_OUTPUT_LIMIT, ms);
        },
        onLanguageModelCallEnd: ({ usage, finishReason }) => {
          inputTokens += usage.inputTokens ?? 0;
          outputTokens += usage.outputTokens ?? 0;
          if (finishReason !== "error") answeredBy = model.id;
        },
        onError: () => undefined, // handled below; the default would log the raw error
      });

      let stepText = "";
      let finish: { reason: string; atLimit: boolean } | null = null;
      let problem: { cause: unknown } | null = null;

      for await (const part of result.stream) {
        if (OUTPUT_PARTS.includes(part.type)) clearTimeout(firstOutputTimer);

        switch (part.type) {
          case "start-step":
            stepText = "";
            break;
          case "text-delta": {
            if (part.text === "") break;
            answeredBy = model.id;
            // Texts of two steps are two paragraphs.
            const text = stepText === "" && reply !== "" ? `\n\n${part.text}` : part.text;
            stepText += part.text;
            reply += text;
            input.emit({ type: "text_delta", text });
            break;
          }
          case "error":
          case "abort":
            // After a time limit the reason is our own error. The parts have only a text of it.
            problem ??= {
              cause: controller.signal.aborted || part.type === "abort" ? controller.signal.reason : part.error,
            };
            controller.abort(); // ends the stream, and this loop with it
            break;
          case "finish":
            finish = { reason: part.finishReason, atLimit: part.stoppedBy === "stop-condition" };
            break;
        }
      }

      const notSaved = guarded.failure();
      if (notSaved) throw notSaved;
      if (problem) throw problem.cause;
      if (finish?.atLimit) throw genieError("STEP_LIMIT");
      // Cut off, blocked by a safety filter, or empty: not an answer.
      if (finish?.reason !== "stop" || stepText.trim() === "") throw genieError("MODEL_ERROR");
      return await result.responseMessages;
    } finally {
      clearTimeout(turnTimer);
      clearTimeout(firstOutputTimer);
      controller.abort(); // nothing of this attempt may go on
    }
  }

  async function answer(): Promise<ModelMessage[]> {
    const connection = await input.openMcp();
    try {
      let instructions = "";

      const tryModel = (model: GenieModel, hasFallback: boolean) =>
        withTools(connection, async (guarded) => {
          if (instructions === "") {
            const cart = await guarded.viewCart();
            const { profile, now, userText } = input;
            instructions = buildInstructions({ profile, cart, gate: guarded.gate(), now: now(), userText });
          }
          return askModel(model, guarded, instructions, hasFallback);
        });

      try {
        return await tryModel(input.model, input.fallbackModel !== null);
      } catch (cause) {
        // Only when the first model call failed: no text was sent, no model call was finished
        // and no tool has run. So the second model starts from the same point.
        const untouched = answeredBy === null && toolCalls === 0;
        if (!input.fallbackModel || !untouched || !canUseFallback(cause)) throw cause;
        console.error(`Genie uses the fallback model after: ${describeError(cause)}`);
        return await tryModel(input.fallbackModel, false);
      }
    } finally {
      await connection.close();
    }
  }

  let messages: ModelMessage[] = [];
  let error: AppError | null = null;
  try {
    messages = await answer();
  } catch (cause) {
    error = toGenieError(cause);
    console.error(`Genie turn failed with ${error.code}: ${describeError(cause)}`);
  }

  gate = endTurn(gate, error === null);
  const changes = changesOf(succeeded, gate);
  // A failed turn is not kept as it was: a tool call without its result would make every later
  // request invalid. The model gets a note instead.
  if (error) messages = [{ role: "assistant", content: failedTurnNote(changes) }];

  return {
    status: error ? "failed" : "done",
    reply,
    messages: [{ role: "user", content: input.userText }, ...messages],
    gate,
    error,
    changes,
    model: answeredBy,
    toolCalls,
    inputTokens,
    outputTokens,
  };
}

// ---------- What a failed turn had already done ----------

export type Changes = {
  done: string[]; // one sentence for each kind of change that worked
  order: boolean; // an order was placed or cancelled, or that is unknown
  cart: boolean; // the cart was changed, or that is unknown
};

function changesOf(succeeded: ToolName[], gate: GateState): Changes {
  const done: string[] = [];
  if (succeeded.includes("add_to_cart")) done.push("The cart was changed.");
  if (succeeded.includes("place_order")) done.push("The order was placed.");
  if (succeeded.includes("cancel_order")) done.push("The order was cancelled.");
  if (gate.uncertain === "cart") done.push("It is not known whether the last cart change worked.");
  if (gate.uncertain === "order") done.push("It is not known whether the last order or cancellation worked.");
  return {
    done,
    order: succeeded.includes("place_order") || succeeded.includes("cancel_order") || gate.uncertain === "order",
    cart: succeeded.includes("add_to_cart") || gate.uncertain === "cart",
  };
}

// The error for the user. After a change, "try again" would be bad advice.
export function failureEvent(error: AppError, changes: Changes): GenieEvent & { type: "error" } {
  let nextStep = error.nextStep ?? "Try again.";
  if (changes.order) nextStep = "Do not order again yet. Ask Genie to check your latest order first.";
  else if (changes.cart) nextStep = "Check your cart before you try again.";
  return { type: "error", code: error.code, message: [error.message, ...changes.done].join(" "), next_step: nextStep };
}

function failedTurnNote(changes: Changes): string {
  const done = changes.done.length > 0 ? changes.done.join(" ") : "Nothing was changed.";
  return `[Note from the app: this turn failed before the reply was finished. ${done} There is no open order preview.]`;
}

// For a turn that never ended, because the server stopped.
export function interruptedTurn(userText: string): ModelMessage[] {
  const note =
    "[Note from the app: this turn was cut off, so it is not known what was done. Check the cart and the latest order before changing anything. There is no open order preview.]";
  return [
    { role: "user", content: userText },
    { role: "assistant", content: note },
  ];
}
