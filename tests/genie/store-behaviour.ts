// What every ConversationStore must do. The memory store and the Postgres store both run these
// tests, so a test or script that uses the memory store behaves like the real chat.
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import type { ConversationStore, FinishedTurn } from "@/server/genie/conversation";
import { EMPTY_GATE, type GateState } from "@/server/genie/gate";
import { CHAT_LOCK_MS, HISTORY_MAX_TURNS, LOAD_MAX_TURNS } from "@/server/genie/limits";

export const START = new Date("2026-12-24T10:00:00.000Z");

export function gateWithPreview(id: string, turn: number, uncertain: GateState["uncertain"] = null): GateState {
  return {
    uncertain,
    preview: {
      id,
      turn,
      highValueAskedTurn: null,
      details: {
        confirmation_id: id,
        expires_at: "2026-12-24T10:10:00.000Z",
        expires_in_seconds: 600,
        restaurant: { id: "R001", name: "Test Kitchen" },
        items: [{ dish_id: "D0001", name: "Dal", unit_price: 100, quantity: 1, line_total: 100 }],
        total: 100,
        delivery_address: { line: "1 Test Road", lat: 12.9, lng: 77.6 },
        eta_minutes: 30,
        warnings: [],
        requires_extra_confirmation: false,
        default_budget: 500,
        over_budget: false,
        budget_message: null,
      },
    },
  };
}

export function finished(changes: Partial<FinishedTurn> = {}): FinishedTurn {
  return {
    status: "done",
    reply: "Hello",
    events: [{ type: "turn_started", turn: 1, message_id: "m" }],
    modelMessages: [{ role: "assistant", content: "Hello" }],
    gate: EMPTY_GATE,
    errorCode: null,
    model: "main",
    toolCalls: 0,
    inputTokens: 10,
    outputTokens: 5,
    durationMs: 1200,
    ...changes,
  };
}

const DUPLICATE = { code: "DUPLICATE_MESSAGE" };
const BUSY = { code: "CHAT_BUSY" };
const NOT_OPEN = { code: "CONFIRMATION_NOT_OPEN", status: 409 };

export function describeStore(
  name: string,
  createStore: (now: () => Date) => ConversationStore,
  newUserId: () => Promise<string>,
) {
  describe(`${name}: conversation store`, () => {
    let time: number;
    let store: ConversationStore;
    let userId: string;

    beforeEach(async () => {
      time = START.getTime();
      store = createStore(() => new Date(time));
      userId = await newUserId();
    });

    const begin = (userText = "hi", messageId: string = randomUUID(), user = userId) =>
      store.beginTurn({ userId: user, messageId, userText });
    const confirm = (confirmationId: string, messageId: string = randomUUID()) =>
      store.beginTurn({ userId, messageId, userText: "yes", confirmationId });

    // One whole turn. Returns its number.
    async function runTurn(userText: string, changes: Partial<FinishedTurn> = {}): Promise<number> {
      const { turn } = await begin(userText);
      await store.finishTurn({ userId, turn }, finished(changes));
      return turn;
    }

    it("starts at turn 1 with an empty gate, and has nothing to load before that", async () => {
      expect(await store.load(userId)).toEqual({ busy: false, turns: [] });
      expect(await begin()).toEqual({ turn: 1, gate: EMPTY_GATE, history: [], closedPreviewId: null });
    });

    it("saves a finished turn, gives it back and releases the lock", async () => {
      const result = finished({ status: "failed", reply: "Part of it", gate: gateWithPreview("c1", 1) });
      const { turn } = await begin("order dal", "m1");
      expect((await store.load(userId)).busy).toBe(true);
      await store.finishTurn({ userId, turn }, result);

      const loaded = {
        turn: 1,
        messageId: "m1",
        userText: "order dal",
        status: "failed",
        reply: "Part of it",
        events: result.events,
        createdAt: START,
      };
      expect(await store.load(userId)).toEqual({ busy: false, turns: [loaded] });
      expect(await begin("yes")).toEqual({
        turn: 2,
        gate: result.gate,
        history: [{ userText: "order dal", modelMessages: result.modelMessages }],
        closedPreviewId: null,
      });
    });

    it("refuses a repeated message id, while the turn runs and after it", async () => {
      const { turn } = await begin("hi", "same");
      await expect(begin("hi", "same")).rejects.toMatchObject(DUPLICATE);
      await store.finishTurn({ userId, turn }, finished());
      await expect(begin("hi", "same")).rejects.toMatchObject(DUPLICATE);
      expect((await store.load(userId)).turns).toHaveLength(1);
    });

    it("is busy until the lock runs out, not one moment longer", async () => {
      await begin();
      time += CHAT_LOCK_MS - 1;
      await expect(begin()).rejects.toMatchObject(BUSY);
      expect((await store.load(userId)).busy).toBe(true);
      time += 1;
      expect((await store.load(userId)).busy).toBe(false);
      expect((await begin()).turn).toBe(2);
    });

    it("cleans up a turn left by a crash: failed, preview dropped, uncertain kept", async () => {
      const { turn } = await begin("place it");
      await store.saveGate({ userId, turn }, gateWithPreview("c1", 0, "order"));
      time += CHAT_LOCK_MS;

      expect(await begin("hello?")).toEqual({
        turn: 2,
        gate: { preview: null, uncertain: "order" },
        history: [{ userText: "place it", modelMessages: null }],
        closedPreviewId: null,
      });
      const { turns } = await store.load(userId);
      expect(turns.map((row) => row.status)).toEqual(["failed", "running"]);
    });

    it("throws for a late save of an old turn, and changes nothing", async () => {
      const old = await begin("old");
      time += CHAT_LOCK_MS;
      const current = await begin("new");
      const gate = gateWithPreview("current", current.turn);
      await store.saveGate({ userId, turn: current.turn }, gate);
      const before = await store.load(userId);

      const oldRef = { userId, turn: old.turn };
      await expect(store.saveGate(oldRef, gateWithPreview("late", 1))).rejects.toThrow("not running");
      await expect(store.finishTurn(oldRef, finished({ reply: "late" }))).rejects.toThrow("not running");
      expect(await store.load(userId)).toEqual(before);

      // The gate is still the current turn's own: finish it with a later message and look.
      await store.finishTurn({ userId, turn: current.turn }, finished({ gate }));
      expect((await begin()).gate).toEqual(gate);
    });

    it("throws when a finished turn is saved again", async () => {
      const turn = await runTurn("hi");
      await expect(store.saveGate({ userId, turn }, EMPTY_GATE)).rejects.toThrow("not running");
      await expect(store.finishTurn({ userId, turn }, finished())).rejects.toThrow("not running");
    });

    it("a clear no closes the preview when the message is accepted, and it stays closed", async () => {
      await runTurn("order dal", { gate: gateWithPreview("c1", 1, "cart") });
      const closed = { preview: null, uncertain: "cart" };
      expect(await begin("cancel it")).toMatchObject({ turn: 2, gate: closed, closedPreviewId: "c1" });

      // The gate was saved with the turn: also a crash before anything else keeps it closed.
      time += CHAT_LOCK_MS;
      expect(await begin("yes")).toMatchObject({ turn: 3, gate: closed, closedPreviewId: null });
      time += CHAT_LOCK_MS;
      await expect(confirm("c1")).rejects.toMatchObject(NOT_OPEN);
    });

    it("anything but a clear no, and no id, leaves the preview open", async () => {
      const gate = gateWithPreview("c1", 1);
      await runTurn("order dal", { gate });
      for (const text of ["no peanuts", "yes"]) {
        const begun = await begin(text);
        expect(begun).toMatchObject({ gate, closedPreviewId: null });
        await store.finishTurn({ userId, turn: begun.turn }, finished({ gate }));
      }
    });

    it("the id of the open preview is accepted", async () => {
      const gate = gateWithPreview("c1", 1);
      await runTurn("order dal", { gate });
      expect(await confirm("c1")).toMatchObject({ turn: 2, gate, closedPreviewId: null });
    });

    it("any other id is refused, stores no turn and leaves the open preview alone", async () => {
      const gate = gateWithPreview("c2", 1);
      await runTurn("order dal", { gate });
      const before = await store.load(userId);
      await expect(confirm("c1", "m-old")).rejects.toMatchObject(NOT_OPEN);
      expect(await store.load(userId)).toEqual(before);

      // Not saved, so the same message id is still free.
      expect(await confirm("c2", "m-old")).toMatchObject({ turn: 2, gate });
    });

    it("an expired id is refused from the exact moment it expires", async () => {
      const gate = gateWithPreview("c1", 1);
      await runTurn("order dal", { gate });
      time = Date.parse(gate.preview!.details.expires_at);
      await expect(confirm("c1")).rejects.toMatchObject(NOT_OPEN);
      time -= 1;
      expect(await confirm("c1")).toMatchObject({ turn: 2, gate });
    });

    it("an id in a chat without any preview is refused", async () => {
      await expect(confirm("c1")).rejects.toMatchObject(NOT_OPEN);
      expect(await store.load(userId)).toEqual({ busy: false, turns: [] });
    });

    it("an id after a crash is refused, because that preview is dropped", async () => {
      const { turn } = await begin("order dal");
      await store.saveGate({ userId, turn }, gateWithPreview("c1", turn));
      time += CHAT_LOCK_MS;
      await expect(confirm("c1")).rejects.toMatchObject(NOT_OPEN);
      expect(await begin("hello?")).toMatchObject({ turn: 2, gate: EMPTY_GATE });
      expect((await store.load(userId)).turns.map((row) => row.status)).toEqual(["failed", "running"]);
    });

    it("a repeated message and a busy chat are answered before the id is looked at", async () => {
      const { turn } = await begin("order dal", "m1");
      await expect(confirm("old", "m1")).rejects.toMatchObject(DUPLICATE);
      await expect(confirm("old")).rejects.toMatchObject(BUSY);
      // A no to a busy chat closes nothing.
      await expect(begin("no")).rejects.toMatchObject(BUSY);
      const gate = gateWithPreview("c1", 1);
      await store.finishTurn({ userId, turn }, finished({ gate }));
      await expect(begin("no", "m1")).rejects.toMatchObject(DUPLICATE);
      expect((await begin()).gate).toEqual(gate);
    });

    it("clear deletes the turns and the preview, and keeps the turn number and uncertain", async () => {
      await runTurn("hi", { gate: gateWithPreview("c1", 1, "cart") });
      await store.clear(userId);
      expect(await store.load(userId)).toEqual({ busy: false, turns: [] });
      expect(await begin()).toEqual({ turn: 2, gate: { preview: null, uncertain: "cart" }, history: [], closedPreviewId: null });
    });

    it("clear is refused while a turn runs, and fine for a user without a chat", async () => {
      await store.clear(userId);
      const { turn } = await begin();
      await expect(store.clear(userId)).rejects.toMatchObject(BUSY);
      await store.finishTurn({ userId, turn }, finished());
      expect((await store.load(userId)).turns).toHaveLength(1);
    });

    it("clear after a crash also stops the old turn from saving", async () => {
      const { turn } = await begin();
      time += CHAT_LOCK_MS;
      await store.clear(userId);
      await expect(store.saveGate({ userId, turn }, EMPTY_GATE)).rejects.toThrow("not running");
      await expect(store.finishTurn({ userId, turn }, finished())).rejects.toThrow("not running");
    });

    // The resent "yes" runs as a new message, but without a preview the gate cannot let it order.
    it("a message resent after clear is a new turn without a preview", async () => {
      await runTurn("order dal", { gate: gateWithPreview("c1", 1) });
      const { turn } = await begin("yes", "yes-id");
      await store.finishTurn({ userId, turn }, finished({ gate: gateWithPreview("c1", 1) }));
      await store.clear(userId);
      expect(await begin("yes", "yes-id")).toEqual({ turn: 3, gate: EMPTY_GATE, history: [], closedPreviewId: null });
    });

    it("keeps two users apart, also with the same message id", async () => {
      const other = await newUserId();
      await begin("mine", "same");
      const theirs = await begin("theirs", "same", other);
      expect(theirs).toEqual({ turn: 1, gate: EMPTY_GATE, history: [], closedPreviewId: null });
      await store.finishTurn({ userId: other, turn: 1 }, finished({ gate: gateWithPreview("c2", 1) }));

      expect((await store.load(other)).turns.map((row) => row.userText)).toEqual(["theirs"]);
      await store.clear(other);
      const mine = await store.load(userId);
      expect(mine.busy).toBe(true);
      expect(mine.turns.map((row) => row.userText)).toEqual(["mine"]);
      await store.finishTurn({ userId, turn: 1 }, finished());
      expect((await begin()).gate).toEqual(EMPTY_GATE);
    });

    it("gives the last turns only, oldest first", async () => {
      for (let i = 1; i <= LOAD_MAX_TURNS + 1; i++) await runTurn(`message ${i}`);
      const { turns } = await store.load(userId);
      expect(turns).toHaveLength(LOAD_MAX_TURNS);
      expect(turns[0].userText).toBe("message 2");
      expect(turns.at(-1)?.userText).toBe(`message ${LOAD_MAX_TURNS + 1}`);

      const { history } = await begin();
      expect(history).toHaveLength(HISTORY_MAX_TURNS);
      expect(history.at(-1)?.userText).toBe(`message ${LOAD_MAX_TURNS + 1}`);
    });

    it("gives model messages back unchanged, with signatures, key order and odd characters", async () => {
      const modelMessages: FinishedTurn["modelMessages"] = [
        { role: "user", content: "naan \u{1F35E} \u0000 'quoted' \\u0000" },
        {
          role: "assistant",
          content: [
            {
              type: "tool-call",
              toolCallId: "call-1",
              toolName: "add_to_cart",
              // jsonb would sort these keys by length.
              input: { quantity: 1, mode: "add", dish_id: "D0001" },
              providerOptions: { google: { thoughtSignature: "AbC+/123==" } },
            },
          ],
        },
        {
          role: "tool",
          content: [
            {
              type: "tool-result",
              toolCallId: "call-1",
              toolName: "add_to_cart",
              output: { type: "json", value: { total: 100, a: null, price: 1.5 } },
            },
          ],
        },
      ];
      await runTurn("add naan", { modelMessages });
      const { history } = await begin();
      // Compared as text, because toEqual does not look at the key order.
      expect(JSON.stringify(history[0].modelMessages)).toBe(JSON.stringify(modelMessages));
    });
  });
}
