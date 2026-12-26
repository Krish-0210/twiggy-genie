// One message of a user, from start to end: begin the turn in the store, run it, save it whole,
// then report the end. The chat API, the scripts and the tests all use this.
import type { ModelMessage } from "ai";
import { failureEvent, interruptedTurn, runTurn } from "./agent";
import { describeError, genieError } from "./errors";
import type { Emit, GenieEvent } from "./events";
import type { GateState } from "./gate";
import { HISTORY_MAX_CHARS, HISTORY_MAX_TURNS } from "./limits";
import type { McpConnection } from "./mcp";
import type { GenieModel } from "./model";
import type { ModelCall } from "./model-calls";
import type { GenieProfile } from "./prompt";

// ---------- What a store must do ----------

export type TurnRef = { userId: string; turn: number };

// modelMessages is null for a turn that never ended, because the server stopped.
export type PastTurn = { userText: string; modelMessages: ModelMessage[] | null };

export type BeginTurnInput = {
  userId: string;
  messageId: string;
  userText: string;
  confirmationId?: string; // the bill on the user's screen, when they pressed Confirm
};

export type BegunTurn = {
  turn: number;
  gate: GateState;
  history: PastTurn[]; // the last HISTORY_MAX_TURNS turns before this one, oldest first
  closedPreviewId: string | null; // the open preview that this message said no to. gate is without it
};

export type FinishedTurn = {
  status: "done" | "failed";
  reply: string;
  events: GenieEvent[]; // everything except the text deltas
  modelMessages: ModelMessage[]; // must come back unchanged: it has the provider's signatures
  gate: GateState;
  errorCode: string | null;
  model: string | null;
  toolCalls: number;
  inputTokens: number;
  outputTokens: number;
  durationMs: number;
};

export type LoadedTurn = {
  turn: number;
  messageId: string;
  userText: string;
  status: "running" | "done" | "failed";
  reply: string;
  events: GenieEvent[];
  createdAt: Date;
};

// One conversation per user. Every function works only on the given user's conversation.
export type ConversationStore = {
  // Takes the lock and starts the next turn, in one step. Throws DUPLICATE_MESSAGE when this user
  // already sent this id, and otherwise CHAT_BUSY while another turn holds the lock. A turn that
  // is still running after its lock ran out is marked as failed, and its preview is dropped.
  // Then openTurn (gate.ts) looks at the message, and its gate is saved with the new turn: a clear
  // no closes the preview. When confirmationId is not the open preview, this throws
  // CONFIRMATION_NOT_OPEN and changes nothing.
  beginTurn(input: BeginTurnInput): Promise<BegunTurn>;
  // Both throw and change nothing unless this turn is still the running one. So a late save can
  // never overwrite a newer turn, and a tool call whose state was not saved is not sent.
  saveGate(ref: TurnRef, gate: GateState): Promise<void>;
  // Saves the turn and the gate and releases the lock, in one step.
  finishTurn(ref: TurnRef, result: FinishedTurn): Promise<void>;
  // The last LOAD_MAX_TURNS turns, oldest first.
  load(userId: string): Promise<{ busy: boolean; turns: LoadedTurn[] }>;
  // Deletes the turns and drops the preview. Keeps the turn number and what is uncertain.
  // Throws CHAT_BUSY while a turn is running.
  clear(userId: string): Promise<void>;
};

// ---------- Sending a message ----------

export type GenieDeps = {
  model: GenieModel;
  fallbackModel: GenieModel | null;
  openMcp: () => Promise<McpConnection>;
  store: ConversationStore;
  now: () => Date;
  logModelCall?: (call: ModelCall) => void;
};

export type GenieMessage = {
  userId: string;
  profile: GenieProfile;
  messageId: string;
  text: string;
  confirmationId?: string; // see BeginTurnInput
};

export type MessageResult = Omit<FinishedTurn, "gate" | "modelMessages"> & { turn: number };

export type StartedMessage = {
  turn: number;
  // Must be called once, because the conversation is locked now. It never throws, and it runs to
  // its end even if nobody listens to the events any more.
  run(emit: Emit): Promise<MessageResult>;
};

export async function sendMessage(deps: GenieDeps & { emit: Emit }, message: GenieMessage): Promise<MessageResult> {
  const started = await startMessage(deps, message);
  return started.run(deps.emit);
}

// The first half: a busy chat, a repeated message or a yes to an old bill is refused here, before
// any event is sent.
// The chat API can still answer with a normal HTTP status then.
export async function startMessage(deps: GenieDeps, message: GenieMessage): Promise<StartedMessage> {
  const { userId, messageId, text, confirmationId } = message;
  const begun = await deps.store.beginTurn({ userId, messageId, userText: text, confirmationId });
  return { turn: begun.turn, run: (emit) => runMessage(deps, message, begun, emit) };
}

async function runMessage(
  deps: GenieDeps,
  message: GenieMessage,
  begun: BegunTurn,
  emitToClient: Emit,
): Promise<MessageResult> {
  const { store, now } = deps;
  const { turn } = begun;
  const ref = { userId: message.userId, turn };
  const startedAt = now().getTime();
  const events: GenieEvent[] = []; // what is saved for the front-end to load later

  // A client that has gone away must not stop the turn.
  function emit(event: GenieEvent): void {
    if (event.type !== "text_delta") events.push(event);
    try {
      emitToClient(event);
    } catch {
      // Ignored on purpose.
    }
  }

  emit({ type: "turn_started", turn, message_id: message.messageId });
  if (begun.closedPreviewId !== null) emit({ type: "preview_closed", confirmation_id: begun.closedPreviewId });

  const outcome = await runTurn({
    model: deps.model,
    fallbackModel: deps.fallbackModel,
    openMcp: deps.openMcp,
    now,
    profile: message.profile,
    turn,
    userText: message.text,
    history: buildHistory(begun.history),
    gate: begun.gate,
    saveGate: (gate) => store.saveGate(ref, gate),
    emit,
    logModelCall: deps.logModelCall,
  });

  const { reply, model, toolCalls, inputTokens, outputTokens } = outcome;
  const durationMs = now().getTime() - startedAt;
  const doneEvent = (status: "done" | "failed"): GenieEvent => ({
    type: "done",
    status,
    model,
    tool_calls: toolCalls,
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    duration_ms: durationMs,
  });

  // The last events are saved with the turn, and sent only after that. So a front-end that loads
  // the conversation again sees the same thing.
  let error = outcome.error;
  let lastEvents: GenieEvent[] = error
    ? [failureEvent(error, outcome.changes), doneEvent("failed")]
    : [...confirmationRequest(outcome.gate, turn), doneEvent("done")];

  try {
    await store.finishTurn(ref, {
      status: outcome.status,
      reply,
      events: [...events, ...lastEvents],
      modelMessages: outcome.messages,
      gate: outcome.gate,
      errorCode: error?.code ?? null,
      model,
      toolCalls,
      inputTokens,
      outputTokens,
      durationMs,
    });
  } catch (cause) {
    // The turn stays marked as running. When its lock has run out, beginTurn cleans it up.
    console.error(`Genie could not save a finished turn: ${describeError(cause)}`);
    error = genieError("TOOLS_UNAVAILABLE", { message: "Genie could not save this reply." });
    error.nextStep = "Wait two minutes, then send a new message.";
    lastEvents = [failureEvent(error, outcome.changes), doneEvent("failed")];
  }

  for (const event of lastEvents) emit(event);

  return {
    turn,
    status: error ? "failed" : "done",
    reply,
    events,
    errorCode: error?.code ?? null,
    model,
    toolCalls,
    inputTokens,
    outputTokens,
    durationMs,
  };
}

// Tells the front-end to ask for a yes: for a preview made in this turn, or for the extra
// question above Rs 2,000 when the server first asked it in this turn.
function confirmationRequest({ preview }: GateState, turn: number): GenieEvent[] {
  if (preview === null) return [];
  const highValue = preview.highValueAskedTurn === turn;
  if (!highValue && preview.turn !== turn) return [];
  return [
    {
      type: "confirmation_request",
      kind: highValue ? "high_value" : "order",
      confirmation_id: preview.id,
      total: preview.details.total,
      expires_at: preview.details.expires_at,
    },
  ];
}

// ---------- History ----------

// The newest turns that fit the limits. Only whole turns are dropped, so a tool call always
// keeps its result.
export function buildHistory(turns: PastTurn[]): ModelMessage[] {
  const kept: ModelMessage[][] = [];
  let chars = 0;
  for (const turn of turns.slice(-HISTORY_MAX_TURNS).reverse()) {
    const messages = turn.modelMessages ?? interruptedTurn(turn.userText);
    chars += JSON.stringify(messages).length;
    if (chars > HISTORY_MAX_CHARS) break;
    kept.unshift(messages);
  }
  return kept.flat();
}
