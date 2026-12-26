// Text the assistant reads: the server instructions and the tool descriptions.
// These say what to do; the rules themselves are enforced by the services.
import {
  CONFIRMATION_TTL_MINUTES,
  HIGH_VALUE_THRESHOLD,
  MAX_QUANTITY_PER_DISH,
} from "@/server/domain/constants";
import { formatRupees } from "@/server/domain/pricing";
import { nextStepFor } from "@/server/errors";

const HIGH_VALUE = formatRupees(HIGH_VALUE_THRESHOLD);

export const SERVER_INSTRUCTIONS =
  "Twiggy food ordering. Find dishes with search_restaurants or get_menu, change the cart with add_to_cart, check it with view_cart, then call preview_order. Show the preview to the user and wait for a clear yes before place_order. Use only ids returned by these tools. The server always applies the user's saved diet, allergens and city, and refuses any dish that breaks them. Every refusal has an error code, a message and a next step: follow the next step and explain it to the user.";

export const TOOL_DESCRIPTIONS = {
  search_restaurants:
    "Find restaurants in the user's city that have dishes matching the filters. Use this first when the user wants food and has not given a restaurant id. The user's saved diet, allergens and city are always applied by the server; diet and exclude_allergens can only make the search stricter. Returns up to limit restaurants (default 5) with their best matching dishes: id, name, price, diet facts, allergens and ETA. If next_offset is not null, call again with offset set to next_offset to get more. If nothing matches, restaurants is empty and empty_reason says which filter to relax. empty_reason.alternatives has up to 3 dishes that can be ordered but miss the wishes in not_met: say that nothing matched, then offer them, and never present them as matches. The restaurant and dish ids used by other tools must come from these results or from get_menu.",
  get_menu:
    "Show the dishes of one restaurant that fit the user's diet and allergens. Dishes that break them are hidden and counted in hidden. Use it after search_restaurants, with a restaurant_id from those results. ordering.can_order says whether this restaurant can take the user's order now (it must be open and in the user's city). Returns up to limit dishes (default 10); if next_offset is not null, call again with offset set to next_offset. Use the dish ids from this result in add_to_cart.",
  add_to_cart:
    "Add a dish to the user's cart, change its quantity, or remove it. dish_id must come from a search_restaurants or get_menu result; never invent ids. mode add (the default) increases the quantity. mode set sets it exactly, and set with quantity 0 removes the dish: for 'make it two' use set 2, and to swap a dish, add the new dish, then set the old one to 0 only if the add succeeded. A cart holds dishes from one restaurant. A dish from another restaurant is refused with DIFFERENT_RESTAURANT: ask the user, and only if they agree send the same call with replace_cart: true, which empties the cart first. " +
    `The server refuses dishes that break the user's diet or allergens, restaurants that are closed or in another city, and quantities outside 1 to ${MAX_QUANTITY_PER_DISH} per dish. Returns the whole cart, including whether it is over the user's budget.`,
  view_cart:
    "Show the user's current cart: items, quantities, line totals, total, ETA, the user's default budget and whether the total is over it. Being over budget is only a warning to tell the user about; it does not block the order. Use it when the user asks what is in the cart, and before preview_order. Takes no arguments.",
  preview_order:
    "Prepare the order for the user's confirmation. Call it when the cart is final, after add_to_cart or view_cart. It re-checks every rule and returns the items, the total, the delivery address from the user's profile, the ETA, warnings (OVER_BUDGET, HIGH_VALUE) and a confirmation_id. Show all of this to the user, including any over-budget warning, and ask them to confirm. " +
    `Over budget is only a warning; an order above ${HIGH_VALUE} needs a second confirmation in place_order. The confirmation_id works once, for ${CONFIRMATION_TTL_MINUTES} minutes. Any cart change or a newer preview makes it unusable, so preview again after a change. Takes no arguments.`,
  place_order:
    "Place the order. Call it only after preview_order, after you showed that preview to the user and they clearly said yes to it. confirmation_id must be the one from the latest preview_order result; never invent or reuse one. " +
    `If the total is above ${HIGH_VALUE}, the first call is always refused with EXTRA_CONFIRMATION_REQUIRED: tell the user the total and ask again, and only if they agree again, call place_order with the same confirmation_id and confirm_high_value: true. The delivery address always comes from the user's profile. Returns the placed order with its order_id.`,
  track_order:
    "Show an order's status (PLACED, ACCEPTED, PREPARING, OUT_FOR_DELIVERY, DELIVERED or CANCELLED), the time of each stage, the promised delivery time and whether it can still be cancelled. Use it when the user asks where their order is. order_id must come from a place_order or track_order result; leave it out to get the user's latest order.",
  cancel_order:
    "Cancel one of the user's orders. Call it only when the user asked to cancel. order_id must come from a place_order or track_order result. An order can be cancelled only while it is PLACED or ACCEPTED; after that the server refuses with CANNOT_CANCEL. Cancelling an order that is already cancelled returns it unchanged.",
} as const;

export type ToolName = keyof typeof TOOL_DESCRIPTIONS;

// Guidance text for the assistant when the SDK refuses a tool's arguments, keyed by tool name
// only. It is not a rule: it never looks at argument values, and every confirmation rule stays
// in placeOrder.
export const PLACE_ORDER_INPUT_NEXT_STEP =
  "Call preview_order, show the preview to the user and wait for their clear yes, then call place_order with the confirmation_id that preview_order returned. Never guess or reuse a confirmation id.";

export const TOOL_INPUT_NEXT_STEPS: Partial<Record<ToolName, string>> = {
  place_order: PLACE_ORDER_INPUT_NEXT_STEP,
};

export function inputErrorNextStep(toolName: unknown): string {
  if (typeof toolName === "string" && Object.hasOwn(TOOL_INPUT_NEXT_STEPS, toolName)) {
    return TOOL_INPUT_NEXT_STEPS[toolName as ToolName] as string;
  }
  return nextStepFor("VALIDATION_ERROR");
}
