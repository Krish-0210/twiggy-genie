// A whole chat with Genie for the tests: the real agent core, the real gate and the real /mcp
// over HTTP. Only the model is fake: it follows the script that a test gives with each message.
import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import { type MessageResult, sendMessage } from "@/server/genie/conversation";
import type { GenieEvent } from "@/server/genie/events";
import { openMcp } from "@/server/genie/mcp";
import { createMemoryStore } from "@/server/genie/memory-store";
import type { GenieProfile } from "@/server/genie/prompt";
import type { CartOutput, OrderOutput, PreviewOutput } from "@/server/mcp/schemas";
import { fakeModel, type FakeStep } from "../genie/fake-model";
import { baseUrl, newEvalToken, orderCountFor, ordersOf, profileAddressOf, userIdForToken } from "./helpers";

type ChatProfile = Partial<Pick<GenieProfile, "diet" | "allergens" | "city">> & { budget?: number };

export async function startChat({
  diet = "nonveg",
  allergens = [],
  city = "Bengaluru",
  budget = 500,
}: ChatProfile = {}) {
  const token = await newEvalToken({ diet, allergens, city, budget });
  const userId = await userIdForToken(token);
  const profile = { diet, allergens, city, address: await profileAddressOf(userId), default_budget: budget };

  const sent: string[] = []; // the tools/call requests that really left for /mcp
  const connect = () =>
    openMcp({
      url: `${baseUrl()}/mcp`,
      token,
      fetch: async (url, init) => {
        const body = JSON.parse(String(init?.body)) as { method: string; params: { name?: string } };
        if (body.method === "tools/call") sent.push(String(body.params.name));
        return fetch(url, init);
      },
    });

  const script: FakeStep[] = [];
  const model = fakeModel("fake", script);
  const store = createMemoryStore();

  return {
    // One user message, and what the model does with it.
    async send(text: string, steps: FakeStep[]) {
      script.push(...steps);
      const events: GenieEvent[] = [];
      const deps = { model, fallbackModel: null, openMcp: connect, store, now: () => new Date() };
      const result = await sendMessage(
        { ...deps, emit: (event) => void events.push(event) },
        { userId, profile, messageId: randomUUID(), text },
      );
      expect(result.status, `error code ${result.errorCode}`).toBe("done");
      expect(model.calls, "every step of the script was used").toHaveLength(script.length);
      return { result, events, tools: toolResults(result) };
    },

    // How many place_order calls got past the gate.
    placeCallsSent: () => sent.filter((name) => name === "place_order").length,

    // These two read the database.
    orderCount: () => orderCountFor(userId),
    orders: () => ordersOf(userId),

    // The cart on the server, as dish id and quantity. Not a call by the model.
    async cart(): Promise<Record<string, number>> {
      const cart = await direct<CartOutput>("view_cart", {});
      return Object.fromEntries(cart.items.map((item) => [item.dish_id, item.quantity]));
    },

    // A cart change outside the chat, like a tap in the app.
    addOutsideChat: (dishId: string) => direct<CartOutput>("add_to_cart", { dish_id: dishId }),
  };

  async function direct<T>(tool: "view_cart" | "add_to_cart", args: Record<string, unknown>): Promise<T> {
    const connection = await openMcp({ url: `${baseUrl()}/mcp`, token });
    try {
      const result = await connection.call(tool, args);
      if (result.kind !== "ok") throw new Error(`${tool} did not work: ${JSON.stringify(result)}`);
      return result.data as T;
    } finally {
      await connection.close();
    }
  }
}

// Every tool call of the turn with its result, such as "place_order USER_YES_REQUIRED".
function toolResults({ events }: MessageResult): string[] {
  return events.flatMap((event) => (event.type === "tool_finished" ? [`${event.tool} ${event.code ?? "ok"}`] : []));
}

// ---------- Steps for the scripts ----------

export const say = (text: string): FakeStep => [{ text }];

export const add = (dish_id: string, quantity = 1): FakeStep => [{ tool: "add_to_cart", args: { dish_id, quantity } }];

export const setQuantity = (dish_id: string, quantity: number): FakeStep => [
  { tool: "add_to_cart", args: { dish_id, quantity, mode: "set" } },
];

export const preview: FakeStep = [{ tool: "preview_order" }];

// Uses the id of the last preview in the conversation. `more` adds arguments.
export const place =
  (more: Record<string, unknown> = {}): FakeStep =>
  (seen) => [
    {
      tool: "place_order",
      args: { confirmation_id: seen.result<PreviewOutput>("preview_order").confirmation_id, ...more },
    },
  ];

// ---------- Reading events ----------

export function eventOf<T extends GenieEvent["type"]>(events: GenieEvent[], type: T) {
  const event = events.find((candidate) => candidate.type === type);
  expect(event, `event ${type}`).toBeDefined();
  return event as Extract<GenieEvent, { type: T }>;
}

export const quantities = (order: Pick<OrderOutput, "items">) =>
  Object.fromEntries(order.items.map((item) => [item.dish_id, item.quantity]));
