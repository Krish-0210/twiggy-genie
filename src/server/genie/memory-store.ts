// Keeps conversations in memory, for the scripts and the tests. It follows the same rules as the
// Postgres store. JavaScript runs one piece of code at a time and nothing here waits in the
// middle, so each function is one step, like a transaction.
import type { ModelMessage } from "ai";
import type { ConversationStore, LoadedTurn, TurnRef } from "./conversation";
import { genieError } from "./errors";
import { clearChat, EMPTY_GATE, endTurn, type GateState, openTurn } from "./gate";
import { CHAT_LOCK_MS, HISTORY_MAX_TURNS, LOAD_MAX_TURNS } from "./limits";

type Turn = LoadedTurn & { modelMessages: ModelMessage[] | null };
type Conversation = { turn: number; gate: GateState; busyUntil: number; turns: Turn[] };

export function createMemoryStore(now: () => Date = () => new Date()): ConversationStore {
  const conversations = new Map<string, Conversation>();

  function conversationOf(userId: string): Conversation {
    let conversation = conversations.get(userId);
    if (!conversation) {
      conversation = { turn: 0, gate: EMPTY_GATE, busyUntil: 0, turns: [] };
      conversations.set(userId, conversation);
    }
    return conversation;
  }

  const isBusy = (conversation: Conversation) => now().getTime() < conversation.busyUntil;

  // The conversation and the row of this turn, only while it is the running one.
  function running({ userId, turn }: TurnRef): { conversation: Conversation; row: Turn } {
    const conversation = conversationOf(userId);
    const row = conversation.turns.find((candidate) => candidate.turn === turn);
    if (conversation.turn !== turn || row?.status !== "running") throw new Error("This turn is not running any more.");
    return { conversation, row };
  }

  return {
    async beginTurn({ userId, messageId, userText, confirmationId }) {
      const conversation = conversationOf(userId);
      if (conversation.turns.some((turn) => turn.messageId === messageId)) throw genieError("DUPLICATE_MESSAGE");
      if (isBusy(conversation)) throw genieError("CHAT_BUSY");

      // The lock is free, so a turn that is still running was left behind.
      const leftover = conversation.turns.find((turn) => turn.status === "running");
      const gate = leftover ? endTurn(conversation.gate, false) : conversation.gate;
      const opening = openTurn(gate, { userText, confirmationId, now: now() });
      if (!opening.ok) throw genieError("CONFIRMATION_NOT_OPEN");

      // Nothing was changed before this line, so a refused message leaves the chat as it was.
      if (leftover) leftover.status = "failed";
      conversation.gate = opening.gate;

      const history = conversation.turns
        .slice(-HISTORY_MAX_TURNS)
        .map(({ userText, modelMessages }) => copy({ userText, modelMessages }));
      conversation.turn += 1;
      conversation.busyUntil = now().getTime() + CHAT_LOCK_MS;
      conversation.turns.push({
        turn: conversation.turn,
        messageId,
        userText,
        status: "running",
        reply: "",
        events: [],
        createdAt: now(),
        modelMessages: null,
      });
      const { closedPreviewId } = opening;
      return { turn: conversation.turn, gate: copy(conversation.gate), history, closedPreviewId };
    },

    async saveGate(ref, gate) {
      running(ref).conversation.gate = copy(gate);
    },

    async finishTurn(ref, result) {
      const { conversation, row } = running(ref);
      const { status, reply, events, modelMessages } = copy(result);
      Object.assign(row, { status, reply, events, modelMessages });
      conversation.gate = copy(result.gate);
      conversation.busyUntil = 0;
    },

    async load(userId) {
      const conversation = conversationOf(userId);
      const turns = conversation.turns.slice(-LOAD_MAX_TURNS).map((row) => ({
        turn: row.turn,
        messageId: row.messageId,
        userText: row.userText,
        status: row.status,
        reply: row.reply,
        events: copy(row.events),
        createdAt: row.createdAt,
      }));
      return { busy: isBusy(conversation), turns };
    },

    async clear(userId) {
      const conversation = conversationOf(userId);
      if (isBusy(conversation)) throw genieError("CHAT_BUSY");
      conversation.turns = [];
      conversation.gate = clearChat(conversation.gate);
    },
  };
}

// Through JSON, like a database column, so a test finds out if something would be lost there.
function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
