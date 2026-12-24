// The Twiggy MCP tools. Each tool is a thin wrapper: parse the arguments with the existing
// REST schema, call one service, pick the output fields. No business rule lives here: the
// diet, allergen, city, open, budget and confirmation rules all run in the services.
//
// Every tool closes over `user`, which always comes from the bearer token, never from a tool
// argument. The endpoint loads it fresh for every request, so a profile change applies at once.
import type { McpServer, ToolAnnotations } from "@modelcontextprotocol/server";
import type { User } from "@/server/db/schema";
import { TOOL_DESCRIPTIONS, type ToolName } from "@/server/mcp/descriptions";
import {
  cartText,
  menuText,
  orderText,
  searchText,
  toCartOutput,
  toMenuOutput,
  toOrderOutput,
  toSearchOutput,
} from "@/server/mcp/present";
import { runTool, toolSuccess } from "@/server/mcp/results";
import {
  cartOutputSchema,
  menuOutputSchema,
  menuToolInputSchema,
  noArgumentsInputSchema,
  orderOutputSchema,
  searchOutputSchema,
  searchToolInputSchema,
  trackOrderToolInputSchema,
} from "@/server/mcp/schemas";
import { trackOrderSchema } from "@/server/schemas/orders";
import { menuInputSchema, searchInputSchema } from "@/server/schemas/search";
import { viewCart } from "@/server/services/cart";
import { trackOrder } from "@/server/services/orders";
import { getMenu, searchRestaurants, viewerFromUser } from "@/server/services/restaurants";

// Titles and hints, set explicitly on every tool. The tools act only on Twiggy's own data, so
// openWorldHint is false everywhere. add_to_cart is destructive because set 0 and replace_cart
// remove items; place_order because it uses up the confirmation id and checks out the cart.
export const TOOL_META: Record<ToolName, { title: string; annotations: ToolAnnotations }> = {
  search_restaurants: { title: "Search restaurants", annotations: hints(true, false, true) },
  get_menu: { title: "Get a restaurant menu", annotations: hints(true, false, true) },
  add_to_cart: { title: "Add, change or remove a cart item", annotations: hints(false, true, false) },
  view_cart: { title: "View the cart", annotations: hints(true, false, true) },
  preview_order: { title: "Preview the order for confirmation", annotations: hints(false, false, false) },
  place_order: { title: "Place the confirmed order", annotations: hints(false, true, false) },
  track_order: { title: "Track an order", annotations: hints(true, false, true) },
  cancel_order: { title: "Cancel an order", annotations: hints(false, true, true) },
};

function hints(readOnly: boolean, destructive: boolean, idempotent: boolean): ToolAnnotations {
  return {
    readOnlyHint: readOnly,
    destructiveHint: destructive,
    idempotentHint: idempotent,
    openWorldHint: false,
  };
}

function config(name: ToolName) {
  return { title: TOOL_META[name].title, description: TOOL_DESCRIPTIONS[name], annotations: TOOL_META[name].annotations };
}

// Drops arguments that were not set, so the strict REST schemas see only the keys the caller
// sent and apply their own defaults.
function setOnly<T extends Record<string, unknown>>(args: T): Partial<T> {
  const result: Partial<T> = {};
  for (const key of Object.keys(args) as (keyof T)[]) {
    if (args[key] !== undefined) result[key] = args[key];
  }
  return result;
}

export function registerTwiggyTools(server: McpServer, user: User): void {
  server.registerTool(
    "search_restaurants",
    { ...config("search_restaurants"), inputSchema: searchToolInputSchema, outputSchema: searchOutputSchema },
    async (args) =>
      runTool(async () => {
        const input = searchInputSchema.parse(
          setOnly({
            q: args.q,
            cuisine: args.cuisine,
            city: args.city,
            diet: args.diet,
            exclude_allergens: args.exclude_allergens,
            max_price: args.max_price,
            max_price_band: args.max_price_band,
            min_rating: args.min_rating,
            max_eta: args.max_eta,
            min_spice: args.min_spice,
            max_spice: args.max_spice,
            is_open: args.open_only ? true : undefined,
            limit: args.limit,
            offset: args.offset,
          }),
        );
        const result = await searchRestaurants(input, viewerFromUser(user));
        const out = toSearchOutput(result, args.open_only);
        return toolSuccess(out, searchText(out));
      }),
  );

  server.registerTool(
    "get_menu",
    { ...config("get_menu"), inputSchema: menuToolInputSchema, outputSchema: menuOutputSchema },
    async (args) =>
      runTool(async () => {
        const input = menuInputSchema.parse(
          setOnly({
            restaurant_id: args.restaurant_id,
            diet: args.diet,
            exclude_allergens: args.exclude_allergens,
            limit: args.limit,
            offset: args.offset,
          }),
        );
        const result = await getMenu(input, viewerFromUser(user));
        const out = toMenuOutput(result);
        return toolSuccess(out, menuText(out));
      }),
  );

  server.registerTool(
    "view_cart",
    { ...config("view_cart"), inputSchema: noArgumentsInputSchema, outputSchema: cartOutputSchema },
    async () =>
      runTool(async () => {
        const result = await viewCart(user.id);
        const out = toCartOutput(result);
        return toolSuccess(out, cartText(out));
      }),
  );

  server.registerTool(
    "track_order",
    { ...config("track_order"), inputSchema: trackOrderToolInputSchema, outputSchema: orderOutputSchema },
    async (args) =>
      runTool(async () => {
        const input = trackOrderSchema.parse(setOnly({ order_id: args.order_id }));
        const result = await trackOrder(user.id, input);
        const out = toOrderOutput(result);
        return toolSuccess(out, orderText(out));
      }),
  );
}
