// The Postgres conversation store: the shared behaviour, and what only a database can get wrong.
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { getDb } from "@/server/db";
import { chatConversations, chatTurns, users } from "@/server/db/schema";
import { createChatStore } from "@/server/services/chat";
import { describeStore, finished, gateWithPreview, START } from "../genie/store-behaviour";
import { makeUser } from "./helpers";

const newUserId = async () => (await makeUser()).user.id;
const store = createChatStore(() => START);

describeStore("postgres", createChatStore, newUserId);

describe("postgres: messages at the same moment", () => {
  // Sends both at once. Returns "started" or the error code of each, sorted.
  async function sendTwo(userId: string, messageIds: [string, string]): Promise<string[]> {
    const results = await Promise.allSettled(
      messageIds.map((messageId) => store.beginTurn({ userId, messageId, userText: "hi" })),
    );
    return results.map((r) => (r.status === "fulfilled" ? "started" : r.reason.code)).sort();
  }

  it("starts one of two first messages, and the other gets CHAT_BUSY (5 times)", async () => {
    for (let i = 0; i < 5; i++) {
      const userId = await newUserId();
      expect(await sendTwo(userId, [randomUUID(), randomUUID()])).toEqual(["CHAT_BUSY", "started"]);
      expect((await store.load(userId)).turns).toHaveLength(1);
    }
  });

  it("does the same in a chat that already exists (5 times)", async () => {
    const userId = await newUserId();
    for (let turn = 1; turn <= 5; turn++) {
      expect(await sendTwo(userId, [randomUUID(), randomUUID()])).toEqual(["CHAT_BUSY", "started"]);
      await store.finishTurn({ userId, turn }, finished());
    }
    expect((await store.load(userId)).turns).toHaveLength(5);
  });

  it("runs a message once when it is sent twice at once (5 times)", async () => {
    for (let i = 0; i < 5; i++) {
      const id = randomUUID();
      expect(await sendTwo(await newUserId(), [id, id])).toEqual(["DUPLICATE_MESSAGE", "started"]);
    }
  });
});

describe("postgres: a no and a Confirm at the same moment", () => {
  it("only one of them runs, and a refused Confirm never leaves a turn (5 times)", async () => {
    for (let i = 0; i < 5; i++) {
      const userId = await newUserId();
      const { turn } = await store.beginTurn({ userId, messageId: randomUUID(), userText: "order dal" });
      await store.finishTurn({ userId, turn }, finished({ gate: gateWithPreview("c1", turn) }));

      const [no, yes] = await Promise.allSettled([
        store.beginTurn({ userId, messageId: randomUUID(), userText: "no" }),
        store.beginTurn({ userId, messageId: randomUUID(), userText: "yes", confirmationId: "c1" }),
      ]);
      expect([no.status, yes.status].sort()).toEqual(["fulfilled", "rejected"]);
      expect((await store.load(userId)).turns).toHaveLength(2);

      // The row itself, not only what beginTurn returned.
      const [row] = await getDb().select().from(chatConversations).where(eq(chatConversations.userId, userId));
      expect(row.gate.preview?.id ?? null).toBe(no.status === "fulfilled" ? null : "c1");
    }
  });
});

describe("postgres: saving", () => {
  it("saves a turn whose text has the character U+0000, which Postgres refuses", async () => {
    const userId = await newUserId();
    const { turn } = await store.beginTurn({ userId, messageId: randomUUID(), userText: "a\u0000b" });
    const events = [{ type: "error" as const, code: "X", message: "bad \u0000 text", next_step: "Try again." }];
    const gate = gateWithPreview("c\u0000", 1);
    await store.saveGate({ userId, turn }, gate);
    await store.finishTurn({ userId, turn }, finished({ reply: "c\u0000d", events, gate }));

    const { turns } = await store.load(userId);
    expect(turns[0]).toMatchObject({ userText: "ab", reply: "cd", events });
  });

  it("saves the numbers, the model and the times of a turn", async () => {
    const userId = await newUserId();
    const { turn } = await store.beginTurn({ userId, messageId: randomUUID(), userText: "hi" });
    await store.finishTurn({ userId, turn }, finished({ status: "failed", errorCode: "MODEL_ERROR", toolCalls: 3 }));
    const [row] = await getDb().select().from(chatTurns).where(eq(chatTurns.userId, userId));
    expect(row).toMatchObject({
      status: "failed",
      errorCode: "MODEL_ERROR",
      model: "main",
      toolCalls: 3,
      inputTokens: 10,
      outputTokens: 5,
      durationMs: 1200,
      createdAt: START,
      finishedAt: START,
    });
  });

  it("saves nothing at all when one part of a finished turn cannot be saved", async () => {
    const userId = await newUserId();
    const { turn } = await store.beginTurn({ userId, messageId: randomUUID(), userText: "hi" });
    // The turn row is written first, then the gate column refuses null.
    const broken = finished({ gate: null as never });
    await expect(store.finishTurn({ userId, turn }, broken)).rejects.toThrow();
    const { busy, turns } = await store.load(userId);
    expect(busy).toBe(true);
    expect(turns[0]).toMatchObject({ status: "running", reply: "" });
  });

  it("deletes the chat together with its user", async () => {
    const userId = await newUserId();
    await store.beginTurn({ userId, messageId: randomUUID(), userText: "hi" });
    await getDb().delete(users).where(eq(users.id, userId));
    expect(await getDb().select().from(chatTurns).where(eq(chatTurns.userId, userId))).toEqual([]);
    expect(await getDb().select().from(chatConversations).where(eq(chatConversations.userId, userId))).toEqual([]);
  });
});
