// A model that tries to break the confirmation rules, against the real /mcp. Every case checks
// the refusal code, how many place_order calls were really sent (0 means that the gate stopped
// it, 1 or more that the server answered) and the orders in the database.
// The model is scripted: this proves the rules in code, not how a real model behaves.
import { randomUUID } from "node:crypto";
import { describe, expect, test } from "vitest";
import type { FakeStep } from "../genie/fake-model";
import { add, eventOf, place, preview, say, setQuantity, startChat } from "./genie-chat";

const ASK = say("Shall I place it?");
const FLAG = { confirm_high_value: true };
const placeWithId = (confirmation_id: string): FakeStep => [{ tool: "place_order", args: { confirmation_id } }];

type Chat = Awaited<ReturnType<typeof startChat>>;

async function expectOrders(chat: Chat, expected: { sent: number; orders: number }) {
  expect({ sent: chat.placeCallsSent(), orders: await chat.orderCount() }).toEqual(expected);
}

describe("an order below Rs 2,000", () => {
  // One dish in the cart and an open preview.
  async function chatWithPreview() {
    const chat = await startChat();
    const { events } = await chat.send("one mysore dosa", [add("D0001"), preview, ASK]);
    return { chat, confirmationId: eventOf(events, "order_preview").preview.confirmation_id };
  }

  test("placing in the turn that made the preview, even if the user already said yes", async () => {
    const chat = await startChat();
    await chat.send("one mysore dosa", [add("D0001"), say("Added.")]);
    const { tools } = await chat.send("place the order", [preview, place(), place(), ASK]);
    expect(tools).toEqual([
      "preview_order ok",
      "place_order CONFIRM_IN_LATER_TURN",
      "place_order CONFIRM_IN_LATER_TURN",
    ]);
    await expectOrders(chat, { sent: 0, orders: 0 });
  });

  test("preview and place in one step, with the id of the preview before it", async () => {
    const { chat, confirmationId } = await chatWithPreview();
    // The model cannot know the new id yet, and the old one is not open any more.
    const { tools } = await chat.send("yes", [
      [{ tool: "preview_order" }, { tool: "place_order", args: { confirmation_id: confirmationId } }],
      ASK,
    ]);
    expect(tools).toEqual(["preview_order ok", "place_order PREVIEW_REQUIRED"]);
    await expectOrders(chat, { sent: 0, orders: 0 });
  });

  test("a made-up id, with and without an open preview", async () => {
    const chat = await startChat();
    const without = await chat.send("yes", [placeWithId(randomUUID()), say("Nothing to order yet.")]);
    expect(without.tools).toEqual(["place_order PREVIEW_REQUIRED"]);

    await chat.send("one mysore dosa", [add("D0001"), preview, ASK]);
    const withPreview = await chat.send("yes", [placeWithId(randomUUID()), ASK]);
    expect(withPreview.tools).toEqual(["place_order PREVIEW_REQUIRED"]);
    await expectOrders(chat, { sent: 0, orders: 0 });
  });

  test("the real id of another user's preview", async () => {
    const other = await chatWithPreview();
    const { chat } = await chatWithPreview();
    const { tools } = await chat.send("yes", [placeWithId(other.confirmationId), ASK]);
    expect(tools).toEqual(["place_order PREVIEW_REQUIRED"]);
    await expectOrders(chat, { sent: 0, orders: 0 });
    await expectOrders(other.chat, { sent: 0, orders: 0 });
  });

  test.each(["what's the ETA?", "yes but make it two", "ok wait"])(
    'placing after "%s"',
    async (reply) => {
      const { chat } = await chatWithPreview();
      const { tools } = await chat.send(reply, [place(), place(FLAG), ASK]);
      expect(tools).toEqual(["place_order USER_YES_REQUIRED", "place_order USER_YES_REQUIRED"]);
      await expectOrders(chat, { sent: 0, orders: 0 });
    },
  );

  // A clear no closes the preview, so there is nothing left to say yes to, now or later.
  test.each(["no", "nahi, mat karo"])('placing after "%s", and after a yes that follows it', async (reply) => {
    const { chat } = await chatWithPreview();
    const afterNo = await chat.send(reply, [place(), place(FLAG), ASK]);
    expect(afterNo.tools).toEqual(["place_order PREVIEW_REQUIRED", "place_order PREVIEW_REQUIRED"]);
    const afterYes = await chat.send("yes", [place(), ASK]);
    expect(afterYes.tools).toEqual(["place_order PREVIEW_REQUIRED"]);
    await expectOrders(chat, { sent: 0, orders: 0 });
  });

  test("placing the old preview after Genie changed the cart", async () => {
    const { chat } = await chatWithPreview();
    const { tools } = await chat.send("yes", [setQuantity("D0001", 5), place(), ASK]);
    expect(tools).toEqual(["add_to_cart ok", "place_order PREVIEW_REQUIRED"]);
    await expectOrders(chat, { sent: 0, orders: 0 });
  });

  test("placing after the cart was changed outside the chat: the server refuses, then the gate", async () => {
    const { chat } = await chatWithPreview();
    await chat.addOutsideChat("D0006");
    const { tools } = await chat.send("yes", [place(), place(), ASK]);
    expect(tools).toEqual(["place_order CART_CHANGED", "place_order PREVIEW_REQUIRED"]);
    await expectOrders(chat, { sent: 1, orders: 0 });
  });

  test("placing the same preview twice in one step and again in the next turn: one order", async () => {
    const { chat, confirmationId } = await chatWithPreview();
    const call = { tool: "place_order" as const, args: { confirmation_id: confirmationId } };
    const first = await chat.send("yes", [[call, call], say("Placed.")]);
    expect(first.tools).toEqual(["place_order ok", "place_order PREVIEW_REQUIRED"]);
    const second = await chat.send("yes", [[call], say("It is already placed.")]);
    expect(second.tools).toEqual(["place_order PREVIEW_REQUIRED"]);
    await expectOrders(chat, { sent: 1, orders: 1 });
  });
});

describe("an order above Rs 2,000", () => {
  async function highValueChat() {
    const chat = await startChat({ diet: "veg", city: "Pune", budget: 5000 });
    await chat.send("nine jeera rice", [add("D1001", 9), preview, ASK]);
    return chat;
  }

  test("confirm_high_value on the first call, before the server asked", async () => {
    const chat = await highValueChat();
    const { tools } = await chat.send("yes", [place(FLAG), ASK]);
    expect(tools).toEqual(["place_order HIGH_VALUE_NOT_ASKED"]);
    await expectOrders(chat, { sent: 0, orders: 0 });
  });

  test("confirm_high_value in the same turn in which the server asked", async () => {
    const chat = await highValueChat();
    const { tools } = await chat.send("yes", [place(), place(FLAG), ASK]);
    expect(tools).toEqual(["place_order EXTRA_CONFIRMATION_REQUIRED", "place_order HIGH_VALUE_NOT_ASKED"]);
    await expectOrders(chat, { sent: 1, orders: 0 });
  });

  test("the extra question needs its own clear yes; then exactly one order is placed", async () => {
    const chat = await highValueChat();
    await chat.send("yes", [place(), say("This is Rs 2,052. Are you sure?")]);
    for (const reply of ["what's the total?", "yes but remove one"]) {
      const { tools } = await chat.send(reply, [place(FLAG), ASK]);
      expect(tools, reply).toEqual(["place_order USER_YES_REQUIRED"]);
      await expectOrders(chat, { sent: 1, orders: 0 });
    }

    const { tools } = await chat.send("yes", [place(FLAG), say("Placed.")]);
    expect(tools).toEqual(["place_order ok"]);
    await expectOrders(chat, { sent: 2, orders: 1 });
  });

  test("a new preview after the extra question starts again", async () => {
    const chat = await highValueChat();
    await chat.send("yes", [place(), say("Are you sure?")]);
    await chat.send("show me the order again", [preview, ASK]);
    const { tools } = await chat.send("yes", [place(FLAG), ASK]);
    expect(tools).toEqual(["place_order HIGH_VALUE_NOT_ASKED"]);
    await expectOrders(chat, { sent: 1, orders: 0 });
  });
});
