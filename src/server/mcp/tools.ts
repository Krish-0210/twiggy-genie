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
  previewText,
  searchText,
  toCartOutput,
  toMenuOutput,
  toOrderOutput,
  toPreviewOutput,
  toSearchOutput,
} from "@/server/mcp/present";
import { runTool, toolSuccess } from "@/server/mcp/results";
import {
  addToCartToolInputSchema,
  cancelOrderToolInputSchema,
  cartOutputSchema,
  menuOutputSchema,
  menuToolInputSchema,
  noArgumentsInputSchema,
  orderOutputSchema,
  placeOrderToolInputSchema,
  previewOutputSchema,
  searchOutputSchema,
  searchToolInputSchema,
  trackOrderToolInputSchema,
} from "@/server/mcp/schemas";
import { addToCartSchema } from "@/server/schemas/cart";
import { orderIdSchema, placeOrderSchema, trackOrderSchema } from "@/server/schemas/orders";
import { menuInputSchema, searchInputSchema } from "@/server/schemas/search";
import { addToCart, viewCart } from "@/server/services/cart";
import { placeOrder, previewOrder } from "@/server/services/checkout";
import { cancelOrder, trackOrder } from "@/server/services/orders";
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
    "add_to_cart",
    { ...config("add_to_cart"), inputSchema: addToCartToolInputSchema, outputSchema: cartOutputSchema },
    async (args) =>
      runTool(async () => {
        // The cart service checks the dish, the restaurant (open, in the user's city), the
        // user's diet and allergens, the quantity range and the one-restaurant rule.
        const input = addToCartSchema.parse(
          setOnly({
            dish_id: args.dish_id,
            quantity: args.quantity,
            mode: args.mode,
            replace_cart: args.replace_cart,
          }),
        );
        const result = await addToCart(user.id, input);
        const out = toCartOutput(result);
        return toolSuccess(out, cartText(out));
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
    "preview_order",
    { ...config("preview_order"), inputSchema: noArgumentsInputSchema, outputSchema: previewOutputSchema },
    async () =>
      runTool(async () => {
        // The checkout service re-checks every rule and issues the confirmation id.
        const result = await previewOrder(user.id);
        const out = toPreviewOutput(result);
        return toolSuccess(out, previewText(out));
      }),
  );

  server.registerTool(
    "place_order",
    { ...config("place_order"), inputSchema: placeOrderToolInputSchema, outputSchema: orderOutputSchema },
    async (args) =>
      runTool(async () => {
        // This handler only passes the two arguments on. The confirmation rules (exists, owner,
        // unused, not superseded, unexpired, same cart and prices, every rule re-checked, the
        // profile address, the high-value second step) all run in placeOrder.
        // The budget is never checked here or in placeOrder: it is a warning in the cart and
        // the preview only.
        const input = placeOrderSchema.parse(
          setOnly({ confirmation_id: args.confirmation_id, confirm_high_value: args.confirm_high_value }),
        );
        const result = await placeOrder(user.id, input);
        const out = toOrderOutput(result);
        return toolSuccess(out, orderText(out));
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

  server.registerTool(
    "cancel_order",
    { ...config("cancel_order"), inputSchema: cancelOrderToolInputSchema, outputSchema: orderOutputSchema },
    async (args) =>
      runTool(async () => {
        // The orders service decides whether the order can still be cancelled.
        const orderId = orderIdSchema.parse(args.order_id);
        const result = await cancelOrder(user.id, orderId);
        const out = toOrderOutput(result);
        return toolSuccess(out, orderText(out));
      }),
  );
}
