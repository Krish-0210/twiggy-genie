// The tools the model gets. Each one goes through the same single path to /mcp:
//   decide -> save the state before -> send -> save the state after -> emit events
// The model has no other way to reach /mcp, so it cannot go around the gate.
import { dynamicTool, jsonSchema, type ToolSet } from "ai";
import type { AppError } from "@/server/errors";
import type { ToolName } from "@/server/mcp/descriptions";
import { formatToolErrorText } from "@/server/mcp/results";
import {
  type CartOutput,
  cartOutputSchema,
  type DishOutput,
  menuOutputSchema,
  orderOutputSchema,
  previewOutputSchema,
  searchOutputSchema,
} from "@/server/mcp/schemas";
import { genieError } from "./errors";
import { type Emit, type FoundDish, type GenieEvent, MAX_DISHES_FOUND, TOOL_LABELS } from "./events";
import {
  afterCall,
  beforeCall,
  type CallResult,
  CHECK_NEXT_STEPS,
  decide,
  errorCodeOf,
  type GateState,
  LOOKUP_TOOLS,
  LOOKUPS_AFTER_NO_MATCH,
  LOOKUPS_PER_TURN,
} from "./gate";
import type { McpConnection } from "./mcp";

export type GuardedToolsOptions = {
  connection: McpConnection;
  gate: GateState; // as saved after the previous turn
  turn: number;
  userText: string; // the user's message of this turn
  saveGate: (state: GateState) => Promise<void>;
  emit: Emit;
  now: () => Date;
};

export type GuardedTools = {
  tools: ToolSet; // for streamText
  // Reads the cart for the core itself: no tool events, but through the same path.
  viewCart(): Promise<CartOutput>;
  // The last saved state.
  gate(): GateState;
  // Set when a state could not be saved. No call is sent after that, and the core must end the
  // turn with this error, because the SDK would hand it to the model and continue.
  failure(): AppError | null;
  // Starts no new call, and waits until the running one is finished and saved.
  stop(): Promise<void>;
};

export function createGuardedTools(options: GuardedToolsOptions): GuardedTools {
  const { connection, turn, userText, now } = options;
  let state = options.gate;
  let failure: AppError | null = null;
  let stopped = false;
  let dishAdded = false; // in this turn, see SWAP_ADD_FIRST in gate.ts
  let lookupsLeft = LOOKUPS_PER_TURN; // in this turn, see ANSWER_NOW in gate.ts

  // ---------- One call at a time ----------

  // A simple queue: each call starts when the one before it is finished and saved. The gate
  // needs this, because every decision uses the state that the previous call left behind.
  let queue: Promise<unknown> = Promise.resolve();

  function inOrder<T>(run: () => Promise<T>): Promise<T> {
    const result = queue.then(() => {
      if (failure) throw failure;
      if (stopped) throw genieError("TOOLS_UNAVAILABLE");
      return run();
    });
    // The caller gets the error. The queue itself goes on.
    queue = result.catch(() => undefined);
    return result;
  }

  // ---------- The path to /mcp ----------

  async function save(next: GateState): Promise<void> {
    if (next === state) return; // reading changes nothing
    try {
      await options.saveGate(next);
    } catch (error) {
      // Only the name: the message could contain saved data.
      console.error("Genie could not save the gate state:", error instanceof Error ? error.name : "unknown error");
      failure = genieError("TOOLS_UNAVAILABLE");
      throw failure;
    }
    state = next;
  }

  // If the first save fails, nothing is sent. If the second one fails, the saved state still
  // says that the result is unknown, which is right. A call is never sent again.
  async function send(tool: ToolName, args: Record<string, unknown>): Promise<CallResult> {
    await save(beforeCall(state, tool));
    const result = await connection.call(tool, args);
    await save(afterCall(state, turn, tool, result));
    return result;
  }

  // A front-end that has gone away must not stop the turn.
  function emit(event: GenieEvent): void {
    try {
      options.emit(event);
    } catch {
      // Ignored on purpose.
    }
  }

  // ---------- A call by the model ----------

  // Returns what the model reads: the structured result, or the three-line error text.
  async function runForModel(tool: ToolName, args: unknown, callId: string): Promise<unknown> {
    const startedAt = now().getTime();
    const step = { call_id: callId, tool, label: TOOL_LABELS[tool] };
    const finished = (code: string | null) =>
      emit({ type: "tool_finished", ...step, ok: code === null, code, duration_ms: now().getTime() - startedAt });

    emit({ type: "tool_started", ...step });

    if (!isObject(args)) {
      finished("VALIDATION_ERROR");
      return BAD_ARGUMENTS_TEXT;
    }
    const refusal = decide(state, { turn, userText, tool, args, dishAdded, lookupsLeft });
    if (refusal) {
      finished(refusal.code);
      return refusal.text;
    }

    let result: CallResult;
    try {
      result = await send(tool, args);
    } catch (error) {
      finished("TOOLS_UNAVAILABLE");
      throw error;
    }

    if (result.kind === "ok") {
      if (tool === "add_to_cart" && args.quantity !== 0) dishAdded = true;
      if (LOOKUP_TOOLS.includes(tool)) {
        lookupsLeft -= 1;
        if (hasOnlyNearMatches(result.data)) lookupsLeft = Math.min(lookupsLeft, LOOKUPS_AFTER_NO_MATCH);
      }
      finished(null);
      const event = dataEvent(tool, result.data);
      if (event) emit(event);
      return result.data;
    }
    if (result.kind === "refused") {
      finished(errorCodeOf(result.text) ?? UNKNOWN_RESULT);
      return result.text;
    }
    finished(UNKNOWN_RESULT);
    return unknownResultText(state);
  }

  const tools: ToolSet = {};
  for (const { name, description, inputSchema } of connection.tools) {
    tools[name] = dynamicTool({
      description,
      // No validation here: /mcp checks the arguments and explains what is wrong.
      inputSchema: jsonSchema(inputSchema as Parameters<typeof jsonSchema>[0]),
      execute: (args, { toolCallId }) => inOrder(() => runForModel(name, args, toolCallId)),
    });
  }

  return {
    tools,

    viewCart: () =>
      inOrder(async () => {
        const result = await send("view_cart", {});
        const cart = result.kind === "ok" ? cartOutputSchema.safeParse(result.data) : null;
        if (cart?.success) return cart.data;
        const loggedOut = result.kind === "refused" && errorCodeOf(result.text) === "UNAUTHORIZED";
        throw genieError(loggedOut ? "UNAUTHORIZED" : "TOOLS_UNAVAILABLE");
      }),

    gate: () => state,
    failure: () => failure,

    async stop() {
      stopped = true;
      await queue;
    },
  };
}

// ---------- Texts and events ----------

const UNKNOWN_RESULT = "UNKNOWN_RESULT";

const BAD_ARGUMENTS_TEXT = formatToolErrorText(
  "VALIDATION_ERROR",
  "The arguments must be a JSON object.",
  "Call the tool again with an object that fits its input schema.",
);

function unknownResultText(state: GateState): string {
  return formatToolErrorText(
    UNKNOWN_RESULT,
    "The ordering service gave no clear answer, so it is not known whether this worked.",
    state.uncertain === null
      ? "Try it once more. If it fails again, tell the user."
      : `Do not repeat it. ${CHECK_NEXT_STEPS[state.uncertain]}`,
  );
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// The dishes, cart, preview or order for the front-end, always from the structured result and
// never from text. Data that does not fit the schema gives no event.
function dataEvent(tool: ToolName, data: unknown): GenieEvent | null {
  switch (tool) {
    case "search_restaurants":
      return dishesEvent(searchDishes(data));
    case "get_menu":
      return dishesEvent(menuDishes(data));
    case "add_to_cart":
    case "view_cart": {
      const cart = cartOutputSchema.safeParse(data);
      return cart.success ? { type: "cart_updated", cart: cart.data } : null;
    }
    case "preview_order": {
      const preview = previewOutputSchema.safeParse(data);
      return preview.success ? { type: "order_preview", preview: preview.data } : null;
    }
    case "place_order":
    case "track_order":
    case "cancel_order": {
      const order = orderOutputSchema.safeParse(data);
      return order.success ? { type: "order_updated", order: order.data } : null;
    }
    default:
      return null;
  }
}

function dishesEvent(dishes: FoundDish[]): GenieEvent | null {
  return dishes.length === 0 ? null : { type: "dishes_found", dishes: dishes.slice(0, MAX_DISHES_FOUND) };
}

// The search found nothing, but has dishes to offer instead. Never true for a menu.
function hasOnlyNearMatches(data: unknown): boolean {
  const search = searchOutputSchema.safeParse(data);
  return search.success && (search.data.empty_reason?.alternatives.length ?? 0) > 0;
}

// The first dish of each open restaurant, then the second of each, and so on, so that the cards
// show several restaurants.
function searchDishes(data: unknown): FoundDish[] {
  const search = searchOutputSchema.safeParse(data);
  if (!search.success) return [];
  const open = search.data.restaurants.filter((restaurant) => restaurant.is_open);
  const rounds = Math.max(0, ...open.map((restaurant) => restaurant.top_dishes.length));
  return Array.from({ length: rounds }, (_, round) =>
    open.flatMap((restaurant) => {
      const dish = restaurant.top_dishes[round];
      return dish ? [foundDish(dish, restaurant)] : [];
    }),
  ).flat();
}

// A menu of a restaurant that cannot take this user's order gives no cards.
function menuDishes(data: unknown): FoundDish[] {
  const menu = menuOutputSchema.safeParse(data);
  if (!menu.success || !menu.data.ordering.can_order) return [];
  return menu.data.dishes.map((dish) => foundDish(dish, menu.data.restaurant));
}

// Every field is picked by name, so a new field of a tool result never reaches the front-end.
function foundDish(dish: DishOutput, restaurant: { id: string; name: string }): FoundDish {
  return {
    dish_id: dish.id,
    name: dish.name,
    restaurant_id: restaurant.id,
    restaurant_name: restaurant.name,
    price: dish.price,
    veg_type: dish.veg_type,
    spice_level: dish.spice_level,
    rating: dish.rating,
    eta_minutes: dish.eta_minutes,
  };
}
