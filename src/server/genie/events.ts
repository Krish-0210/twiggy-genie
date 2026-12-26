// The events of one chat turn. The chat endpoint sends them to the front-end, the scripts print
// them. They never contain a token, a key, the model's reasoning or a raw error.
import type { ToolName } from "@/server/mcp/descriptions";
import type { CartOutput, DishOutput, OrderOutput, PreviewOutput } from "@/server/mcp/schemas";

// What the user reads while a tool runs. These 8 tools are also the only ones Genie may use.
export const TOOL_LABELS: Record<ToolName, string> = {
  search_restaurants: "Searching restaurants",
  get_menu: "Reading the menu",
  add_to_cart: "Updating the cart",
  view_cart: "Checking the cart",
  preview_order: "Preparing the order preview",
  place_order: "Placing the order",
  track_order: "Checking the order",
  cancel_order: "Cancelling the order",
};

type ToolStep = { call_id: string; tool: ToolName; label: string };

// A dish to show as a card. Only these facts: never a description or other restaurant text.
export const MAX_DISHES_FOUND = 6;

export type FoundDish = Pick<DishOutput, "name" | "price" | "veg_type" | "spice_level" | "rating" | "eta_minutes"> & {
  dish_id: string;
  restaurant_id: string;
  restaurant_name: string;
};

export type GenieEvent =
  | { type: "turn_started"; turn: number; message_id: string }
  // The user's message was a clear no, so this preview can no longer be confirmed.
  | { type: "preview_closed"; confirmation_id: string }
  | { type: "text_delta"; text: string }
  | ({ type: "tool_started" } & ToolStep)
  // code is null on success
  | ({ type: "tool_finished"; ok: boolean; code: string | null; duration_ms: number } & ToolStep)
  | { type: "dishes_found"; dishes: FoundDish[] } // from a search or a menu, 1 to MAX_DISHES_FOUND
  | { type: "cart_updated"; cart: CartOutput }
  | { type: "order_preview"; preview: PreviewOutput }
  | {
      type: "confirmation_request";
      kind: "order" | "high_value";
      confirmation_id: string;
      total: number;
      expires_at: string;
    }
  | { type: "order_updated"; order: OrderOutput } // placed, tracked or cancelled
  | { type: "error"; code: string; message: string; next_step: string }
  | {
      type: "done";
      status: "done" | "failed";
      model: string | null; // the model that answered, null when none did
      tool_calls: number;
      input_tokens: number;
      output_tokens: number;
      duration_ms: number;
    };

export type Emit = (event: GenieEvent) => void;
