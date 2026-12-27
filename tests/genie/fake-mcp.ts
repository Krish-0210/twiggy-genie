// A connection to /mcp that answers from a function, with one cart, preview and order.
import { TOOL_LABELS } from "@/server/genie/events";
import type { CallResult } from "@/server/genie/gate";
import type { McpConnection } from "@/server/genie/mcp";
import type { ToolName } from "@/server/mcp/descriptions";
import { formatToolErrorText } from "@/server/mcp/results";
import type { CartOutput, OrderOutput, PreviewOutput, SearchOutput } from "@/server/mcp/schemas";

const line = { dish_id: "D0001", name: "Dal", unit_price: 100, quantity: 1, line_total: 100 };
const delivery_address = { line: "1 Test Road", lat: 12.9, lng: 77.6 };
const budget = { default_budget: 500, over_budget: false, budget_message: null };

export const CART: CartOutput = {
  restaurant: { id: "R001", name: "Test Kitchen", city: "Bengaluru", is_open: true },
  items: [line],
  item_count: 1,
  total: 100,
  eta_minutes: 30,
  ...budget,
};

export const PREVIEW: PreviewOutput = {
  confirmation_id: "c1",
  expires_at: "2026-12-24T10:10:00.000Z",
  expires_in_seconds: 600,
  restaurant: { id: "R001", name: "Test Kitchen" },
  items: [line],
  total: 100,
  delivery_address,
  eta_minutes: 30,
  warnings: [],
  requires_extra_confirmation: false,
  ...budget,
};

export const ORDER: OrderOutput = {
  order_id: "o1",
  status: "PLACED",
  can_cancel: true,
  restaurant: { id: "R001", name: "Test Kitchen" },
  items: [line],
  total: 100,
  delivery_address,
  eta_minutes: 30,
  placed_at: "2026-12-24T10:00:00.000Z",
  delivered_by: "2026-12-24T10:30:00.000Z",
  cancelled_at: null,
  timeline: [],
  demo_speed: 1,
  demo_note: null,
};

// A search that found nothing, with one dish to offer instead.
export const NO_MATCH: SearchOutput = {
  applied_filters: { city: "Bengaluru", diet: "veg", allergens: [], q: "pizza", open_only: false },
  total_matches: 0,
  offset: 0,
  limit: 10,
  next_offset: null,
  restaurants: [],
  empty_reason: {
    filter: "q",
    message: "Nothing matches these words.",
    relax_filter: "q",
    suggestion: "Offer a near match.",
    alternatives: [
      {
        id: "D0001",
        name: "Dal",
        price: 100,
        veg_type: "veg",
        jain_friendly: false,
        spice_level: 2,
        allergens: [],
        rating: 4.2,
        prep_minutes: 15,
        eta_minutes: 30,
        restaurant: { id: "R001", name: "Test Kitchen", city: "Bengaluru", cuisine: "Indian" },
        not_met: ["q"],
      },
    ],
    alternatives_note: "These do not match the words.",
  },
};

export const ok = (data: unknown): CallResult => ({ kind: "ok", data });
export const refused = (code: string): CallResult => ({ kind: "refused", text: formatToolErrorText(code, "No.", "Ask.") });

export const NORMAL_ANSWERS: Record<ToolName, CallResult> = {
  search_restaurants: ok({ restaurants: [{ id: "R001", top_dishes: [{ id: "D0001" }] }] }),
  get_menu: ok({ dishes: [{ id: "D0001" }] }),
  add_to_cart: ok(CART),
  view_cart: ok(CART),
  preview_order: ok(PREVIEW),
  place_order: ok(ORDER),
  track_order: ok(ORDER),
  cancel_order: ok({ ...ORDER, status: "CANCELLED" }),
};

export type FakeMcp = McpConnection & { sent: { tool: ToolName; args: Record<string, unknown> }[]; closed: number };

export function fakeMcp(answer?: (tool: ToolName) => CallResult | Promise<CallResult> | undefined): FakeMcp {
  const mcp: FakeMcp = {
    sent: [],
    closed: 0,
    tools: (Object.keys(TOOL_LABELS) as ToolName[]).map((name) => ({
      name,
      description: `About ${name}`,
      inputSchema: { type: "object" },
    })),
    async call(tool, args) {
      if (mcp.closed > 0) throw new Error("The connection was already closed");
      mcp.sent.push({ tool, args });
      return (await answer?.(tool)) ?? NORMAL_ANSWERS[tool];
    },
    async close() {
      mcp.closed += 1;
    },
  };
  return mcp;
}
