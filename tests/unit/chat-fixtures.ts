// Example turns for the chat tests: the streams of README "Example streams", with whole objects.
import { applyEvent, newTurn } from "@/client/chat/turns";
import type { GenieEvent, OrderOutput, PreviewOutput, SavedTurn, Turn } from "@/client/chat/types";
import type { ToolName } from "@/server/mcp/descriptions";

export const EXPIRES_AT = "2026-12-24T19:15:29.140Z";
export const BEFORE_EXPIRY = new Date("2026-12-24T19:06:00.000Z");

const restaurant = { id: "R001", name: "Chaat Hub 1" };
const items = [{ dish_id: "D0001", name: "Mysore Masala Dosa", unit_price: 343, quantity: 1, line_total: 343 }];
const delivery_address = { line: "Bengaluru city centre", lat: 12.97, lng: 77.59 };

export function preview(id = "cnf_1", total = 343): PreviewOutput {
  return {
    confirmation_id: id,
    expires_at: EXPIRES_AT,
    expires_in_seconds: 600,
    restaurant,
    items,
    total,
    delivery_address,
    eta_minutes: 35,
    warnings: [],
    requires_extra_confirmation: total > 2000,
    default_budget: 500,
    over_budget: false,
    budget_message: null,
  };
}

export function order(id = "order-1", status: OrderOutput["status"] = "PLACED"): OrderOutput {
  return {
    order_id: id,
    status,
    can_cancel: status === "PLACED",
    restaurant,
    items,
    total: 343,
    delivery_address,
    eta_minutes: 35,
    placed_at: "2026-12-24T19:06:00.000Z",
    delivered_by: "2026-12-24T19:41:00.000Z",
    cancelled_at: null,
    timeline: [{ status: "PLACED", at: "2026-12-24T19:06:00.000Z" }],
    demo_speed: 1,
    demo_note: null,
  };
}

let calls = 0;

// code null: the call worked.
export function tool(name: ToolName, code: string | null = null): GenieEvent[] {
  const step = { call_id: `call-${(calls += 1)}`, tool: name, label: `Label of ${name}` };
  return [
    { type: "tool_started", ...step },
    { type: "tool_finished", ...step, ok: code === null, code, duration_ms: 64 },
  ];
}

export const text = (value: string): GenieEvent => ({ type: "text_delta", text: value });
export const previewEvent = (id?: string, total?: number): GenieEvent => ({
  type: "order_preview",
  preview: preview(id, total),
});
export const orderEvent = (id?: string, status?: OrderOutput["status"]): GenieEvent => ({
  type: "order_updated",
  order: order(id, status),
});
export const ask = (kind: "order" | "high_value" = "order", id = "cnf_1", total = 343): GenieEvent => ({
  type: "confirmation_request",
  kind,
  confirmation_id: id,
  total,
  expires_at: EXPIRES_AT,
});
export const failure: GenieEvent = {
  type: "error",
  code: "MODEL_TIMEOUT",
  message: "Genie took too long to answer.",
  next_step: "Try again.",
};
export const done = (status: "done" | "failed" = "done"): GenieEvent => ({
  type: "done",
  status,
  model: "fake",
  tool_calls: 1,
  input_tokens: 200,
  output_tokens: 20,
  duration_ms: 185,
});
export const started = (turn: number, messageId: string): GenieEvent => ({
  type: "turn_started",
  turn,
  message_id: messageId,
});

// ---------- The README examples ----------

export const NORMAL_ORDER: GenieEvent[] = [
  started(1, "m1"),
  ...tool("search_restaurants"),
  {
    type: "dishes_found",
    dishes: [
      {
        dish_id: "D0001",
        name: "Mysore Masala Dosa",
        restaurant_id: "R001",
        restaurant_name: "Chaat Hub 1",
        price: 343,
        veg_type: "veg",
        spice_level: 2,
        rating: 4.4,
        eta_minutes: 35,
      },
    ],
  },
  ...tool("add_to_cart"),
  {
    type: "cart_updated",
    cart: {
      restaurant: { ...restaurant, city: "Bengaluru", is_open: true },
      items,
      item_count: 1,
      total: 343,
      eta_minutes: 35,
      default_budget: 500,
      over_budget: false,
      budget_message: null,
    },
  },
  ...tool("preview_order"),
  previewEvent(),
  text("I added one Mysore Masala Dosa, "),
  text("₹343. ठीक है? "),
  text("Shall I place the order?"),
  ask(),
  done(),
];

export const YES_PLACED: GenieEvent[] = [
  started(2, "m2"),
  ...tool("place_order"),
  orderEvent(),
  text("Done! Your order is placed."),
  done(),
];

export const HIGH_VALUE_ASKED: GenieEvent[] = [
  started(2, "m2"),
  ...tool("place_order", "EXTRA_CONFIRMATION_REQUIRED"),
  text("This order is above Rs 2,000. Please confirm once more: place it for Rs 2,052?"),
  ask("high_value", "cnf_1", 2052),
  done(),
];

// ---------- Turns ----------

export function liveTurn(messageId: string, userText: string, events: GenieEvent[]): Turn {
  return events.reduce(applyEvent, newTurn(messageId, userText));
}

// What the server saves for the same events.
export function savedTurn(messageId: string, message: string, events: GenieEvent[]): SavedTurn {
  const end = events.find((event) => event.type === "done");
  return {
    turn: 1,
    message_id: messageId,
    message,
    reply: events.map((event) => (event.type === "text_delta" ? event.text : "")).join(""),
    status: end?.status ?? "running",
    events: events.filter((event) => event.type !== "text_delta"),
    created_at: "2026-12-24T19:05:28.000Z",
  };
}

export function toSse(events: GenieEvent[], lineBreak = "\n"): Uint8Array {
  const frames = events.map((event) =>
    [`event: ${event.type}`, `data: ${JSON.stringify(event)}`, "", ""].join(lineBreak),
  );
  return new TextEncoder().encode(frames.join(""));
}

// Ends with an error when breaks is true, like a lost connection.
export function streamOf(pieces: Uint8Array[], breaks = false): ReadableStream<Uint8Array> {
  const left = [...pieces];
  return new ReadableStream({
    pull(controller) {
      const piece = left.shift();
      if (piece) controller.enqueue(piece);
      else if (breaks) controller.error(new TypeError("network error"));
      else controller.close();
    },
  });
}
