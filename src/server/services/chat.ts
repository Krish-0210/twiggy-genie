// Chat service: keeps every user's conversation with Genie in Postgres. No Next.js imports.
// It follows the same rules as the memory store; both pass the same tests.
//
// Every query filters by the user id, and the id comes from the login. So one user can never
// read or change the chat of another.
import { and, desc, eq } from "drizzle-orm";
import { getDb, type DbTransaction } from "@/server/db";
import { chatConversations, chatTurns } from "@/server/db/schema";
import type { ConversationStore, TurnRef } from "@/server/genie/conversation";
import { genieError } from "@/server/genie/errors";
import { clearChat, EMPTY_GATE, endTurn, openTurn } from "@/server/genie/gate";
import { CHAT_LOCK_MS, HISTORY_MAX_TURNS, LOAD_MAX_TURNS } from "@/server/genie/limits";

type Conversation = typeof chatConversations.$inferSelect;

export function createChatStore(now: () => Date = () => new Date()): ConversationStore {
  const isBusy = ({ busyUntil }: Pick<Conversation, "busyUntil">) =>
    busyUntil !== null && now().getTime() < busyUntil.getTime();

  return {
    async beginTurn({ userId, messageId, userText, confirmationId }) {
      return getDb().transaction(async (tx) => {
        // 1. Lock the conversation row, so two messages at the same moment go one after the other.
        //    The first message creates the row. If two first messages race, one insert wins, the
        //    other does nothing, and both then lock that one row.
        await tx.insert(chatConversations).values({ userId, gate: EMPTY_GATE }).onConflictDoNothing();
        const conversation = await lockConversation(tx, userId);
        if (!conversation) throw new Error("Could not create the conversation");

        // 2. The same message again. Checked before "busy", so a resend always gets this answer.
        const [duplicate] = await tx
          .select({ id: chatTurns.id })
          .from(chatTurns)
          .where(and(eq(chatTurns.userId, userId), eq(chatTurns.messageId, messageId)));
        if (duplicate) throw genieError("DUPLICATE_MESSAGE");

        // 3. Another turn is still running.
        if (isBusy(conversation)) throw genieError("CHAT_BUSY");

        // 4. The lock is free, so a turn that is still running was left behind by a crash. The
        //    user may never have seen its preview, so the preview is dropped.
        const startedAt = now();
        const leftovers = await tx
          .update(chatTurns)
          .set({ status: "failed", finishedAt: startedAt })
          .where(and(eq(chatTurns.userId, userId), eq(chatTurns.status, "running")))
          .returning({ id: chatTurns.id });
        const gateBefore = leftovers.length > 0 ? endTurn(conversation.gate, false) : conversation.gate;

        // 5. A yes to a bill that is not the open one is refused, and a clear no closes the open
        //    one. The row is locked, so no other message can change the preview in between.
        //    Throwing also undoes step 4.
        const opening = openTurn(gateBefore, { userText, confirmationId, now: startedAt });
        if (!opening.ok) throw genieError("CONFIRMATION_NOT_OPEN");
        const { gate, closedPreviewId } = opening;

        // 6. The turns the model may see again. Read newest first, returned oldest first.
        const history = await tx
          .select({ userText: chatTurns.userText, modelMessages: chatTurns.modelMessages })
          .from(chatTurns)
          .where(eq(chatTurns.userId, userId))
          .orderBy(desc(chatTurns.turn))
          .limit(HISTORY_MAX_TURNS);

        // 7. Start the turn, save the gate and take the lock.
        const turn = conversation.turn + 1;
        await tx
          .insert(chatTurns)
          .values({ userId, turn, messageId, userText: withoutNul(userText), createdAt: startedAt });
        await tx
          .update(chatConversations)
          .set({ turn, gate, busyUntil: new Date(startedAt.getTime() + CHAT_LOCK_MS), updatedAt: startedAt })
          .where(eq(chatConversations.userId, userId));
        return { turn, gate, history: history.reverse(), closedPreviewId };
      });
    },

    async saveGate(ref, gate) {
      await getDb().transaction(async (tx) => {
        await lockRunningTurn(tx, ref);
        await tx
          .update(chatConversations)
          .set({ gate, updatedAt: now() })
          .where(eq(chatConversations.userId, ref.userId));
      });
    },

    // One transaction: the turn, the gate and the lock are saved together or not at all.
    async finishTurn(ref, result) {
      await getDb().transaction(async (tx) => {
        await lockRunningTurn(tx, ref);
        const finishedAt = now();
        const { gate, ...turnResult } = result;
        await tx
          .update(chatTurns)
          .set({ ...turnResult, reply: withoutNul(result.reply), finishedAt })
          .where(and(eq(chatTurns.userId, ref.userId), eq(chatTurns.turn, ref.turn)));
        await tx
          .update(chatConversations)
          .set({ gate, busyUntil: null, updatedAt: finishedAt })
          .where(eq(chatConversations.userId, ref.userId));
      });
    },

    async load(userId) {
      // "repeatable read" makes both queries see the same moment. Without it, a turn that starts
      // or ends between them could be shown as running in a chat that is not busy.
      return getDb().transaction(
        async (tx) => {
          const [conversation] = await tx
            .select({ busyUntil: chatConversations.busyUntil })
            .from(chatConversations)
            .where(eq(chatConversations.userId, userId));
          const turns = await tx
            .select({
              turn: chatTurns.turn,
              messageId: chatTurns.messageId,
              userText: chatTurns.userText,
              status: chatTurns.status,
              reply: chatTurns.reply,
              events: chatTurns.events,
              createdAt: chatTurns.createdAt,
            })
            .from(chatTurns)
            .where(eq(chatTurns.userId, userId))
            .orderBy(desc(chatTurns.turn))
            .limit(LOAD_MAX_TURNS);
          return { busy: conversation !== undefined && isBusy(conversation), turns: turns.reverse() };
        },
        { isolationLevel: "repeatable read", accessMode: "read only" },
      );
    },

    // The deleted message ids are forgotten too, so an old message could be sent again. It is
    // then a new message, and it cannot place an order, because the preview is gone.
    async clear(userId) {
      await getDb().transaction(async (tx) => {
        const conversation = await lockConversation(tx, userId);
        if (!conversation) return; // this user never wrote anything
        if (isBusy(conversation)) throw genieError("CHAT_BUSY");
        await tx.delete(chatTurns).where(eq(chatTurns.userId, userId));
        await tx
          .update(chatConversations)
          .set({ gate: clearChat(conversation.gate), updatedAt: now() })
          .where(eq(chatConversations.userId, userId));
      });
    },
  };
}

// Locks the user's conversation row until the transaction ends. Every write does this first, so
// writes to one conversation can neither mix nor deadlock.
async function lockConversation(tx: DbTransaction, userId: string): Promise<Conversation | undefined> {
  const [conversation] = await tx
    .select()
    .from(chatConversations)
    .where(eq(chatConversations.userId, userId))
    .for("update");
  return conversation;
}

// Throws unless this turn is still the running one. An old turn that was given up must not
// overwrite a newer one, and must not send a tool call after its state could not be saved.
async function lockRunningTurn(tx: DbTransaction, { userId, turn }: TurnRef): Promise<void> {
  const conversation = await lockConversation(tx, userId);
  const [row] = await tx
    .select({ status: chatTurns.status })
    .from(chatTurns)
    .where(and(eq(chatTurns.userId, userId), eq(chatTurns.turn, turn)));
  if (conversation?.turn !== turn || row?.status !== "running") throw new Error("This turn is not running any more.");
}

// Postgres text cannot hold the character U+0000. It is invisible and means nothing in a chat, so
// it is left out instead of failing the whole save.
function withoutNul(text: string): string {
  return text.replaceAll("\u0000", "");
}
