// Turns service results into tool outputs and short texts.
//
// These functions only choose and format fields; every rule and fact comes from the services.
// Each to*Output names every output field by hand and never spreads a service object, so
// restaurant free text (which the services still return for REST) can never reach a tool
// result. Each returns the output schema's type, so a missing or extra field fails the build.
import type { CartView } from "@/server/services/cart";
import type { OrderPreviewJson } from "@/server/services/checkout";
import type { OrderJson } from "@/server/services/orders";
import type { getMenu, searchRestaurants } from "@/server/services/restaurants";
import { formatRupees } from "@/server/domain/pricing";
import type {
  AlternativeOutput,
  CartOutput,
  DishOutput,
  LineOutput,
  MenuOutput,
  OrderOutput,
  PreviewOutput,
  SearchOutput,
} from "@/server/mcp/schemas";

type SearchResult = Awaited<ReturnType<typeof searchRestaurants>>;
type MenuResult = Awaited<ReturnType<typeof getMenu>>;
type ServiceDish = SearchResult["restaurants"][number]["top_dishes"][number];
type ServiceAlternative = NonNullable<SearchResult["empty_reason"]>["alternatives"][number];
type ServiceLine = CartView["items"][number];

// Search and menu return null for these only for anonymous callers. Every MCP call has a
// logged-in user, so null here is a bug, not a user mistake.
function required<T>(value: T | null, what: string): T {
  if (value === null) throw new Error(`The service returned no ${what} for a logged-in user`);
  return value;
}

function toDish(dish: ServiceDish): DishOutput {
  return {
    id: dish.id,
    name: dish.name,
    price: dish.price,
    veg_type: dish.veg_type,
    jain_friendly: dish.jain_friendly,
    spice_level: dish.spice_level,
    allergens: dish.allergens,
    rating: dish.rating,
    prep_minutes: dish.prep_minutes,
    eta_minutes: dish.eta_minutes,
  };
}

function toAlternative(alternative: ServiceAlternative): AlternativeOutput {
  const { restaurant } = alternative;
  return {
    ...toDish(alternative),
    restaurant: { id: restaurant.id, name: restaurant.name, city: restaurant.city, cuisine: restaurant.cuisine },
    not_met: alternative.not_met,
  };
}

function toLine(line: ServiceLine): LineOutput {
  return {
    dish_id: line.dish_id,
    name: line.name,
    unit_price: line.unit_price,
    quantity: line.quantity,
    line_total: line.line_total,
  };
}

function openText(open: boolean): string {
  return open ? "open" : "closed";
}

function lineText(line: LineOutput): string {
  return `${line.quantity} x ${line.dish_id} ${line.name} = ${formatRupees(line.line_total)}`;
}

// The one over-budget line, used by the cart and the preview texts. The budget is only a
// warning: it never blocks an order.
export function overBudgetLine(budgetMessage: string): string {
  return `Over budget warning: ${budgetMessage} This is only a warning; the order can still be placed.`;
}

// ---------- search_restaurants ----------

// openOnly is the tool argument: the handler sends is_open: true to the service exactly when
// it is true.
export function toSearchOutput(result: SearchResult, openOnly: boolean): SearchOutput {
  const filters = result.applied_filters;
  return {
    applied_filters: {
      city: required(filters.city, "city"),
      diet: filters.diet,
      allergens: filters.allergens,
      cuisine: filters.cuisine,
      q: filters.q,
      max_price: filters.max_price,
      max_price_band: filters.max_price_band,
      min_rating: filters.min_rating,
      max_eta: filters.max_eta,
      min_spice: filters.min_spice,
      max_spice: filters.max_spice,
      open_only: openOnly,
    },
    total_matches: result.total_matches,
    offset: result.offset,
    limit: filters.limit,
    next_offset: result.next_offset,
    restaurants: result.restaurants.map((restaurant) => ({
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      cuisine: restaurant.cuisine,
      rating: restaurant.rating,
      price_band: restaurant.price_band,
      is_open: restaurant.is_open,
      distance_km: restaurant.distance_km,
      eta_minutes: restaurant.eta_minutes,
      matching_dish_count: restaurant.matching_dish_count,
      top_dishes: restaurant.top_dishes.map(toDish),
    })),
    empty_reason: result.empty_reason
      ? {
          filter: result.empty_reason.filter,
          message: result.empty_reason.message,
          relax_filter: result.empty_reason.relax_filter,
          suggestion: result.empty_reason.suggestion,
          alternatives: result.empty_reason.alternatives.map(toAlternative),
          alternatives_note: result.empty_reason.alternatives_note,
        }
      : null,
  };
}

export function searchText(output: SearchOutput): string {
  if (output.empty_reason) {
    const { message, suggestion, alternatives, alternatives_note: note } = output.empty_reason;
    const lines = [`No restaurants found. ${message} ${suggestion}`];
    if (note !== null) lines.push(note);
    for (const d of alternatives) {
      lines.push(
        `${d.id} ${d.name} ${formatRupees(d.price)} · ETA ${d.eta_minutes} min · from ${d.restaurant.id} ${d.restaurant.name}`,
      );
    }
    return lines.join("\n");
  }
  const { city, diet, allergens } = output.applied_filters;
  const avoiding = allergens.length > 0 ? `, avoiding ${allergens.join(", ")}` : "";
  const found = `Found ${output.total_matches} restaurants in ${city} for diet ${diet}${avoiding}.`;
  if (output.restaurants.length === 0) {
    return `${found}\nNo more results.`;
  }

  const lines = [`${found} Showing ${output.offset + 1} to ${output.offset + output.restaurants.length}.`];
  for (const r of output.restaurants) {
    const dishes = r.top_dishes.map((d) => `${d.id} ${d.name} ${formatRupees(d.price)}`).join("; ");
    lines.push(
      `${r.id} ${r.name} · ${r.cuisine} · rating ${r.rating} · ${openText(r.is_open)} · ETA ${r.eta_minutes} min · dishes: ${dishes}`,
    );
  }
  if (output.next_offset !== null) lines.push(`More: call again with offset ${output.next_offset}.`);
  return lines.join("\n");
}

// ---------- get_menu ----------

export function toMenuOutput(result: MenuResult): MenuOutput {
  const ordering = required(result.ordering, "ordering");
  const filteredFor = required(result.filtered_for, "diet filter");
  return {
    restaurant: {
      id: result.restaurant.id,
      name: result.restaurant.name,
      city: result.restaurant.city,
      cuisine: result.restaurant.cuisine,
      rating: result.restaurant.rating,
      price_band: result.restaurant.price_band,
      is_open: result.restaurant.is_open,
      distance_km: result.restaurant.distance_km,
    },
    ordering: { can_order: ordering.can_order, code: ordering.code, reason: ordering.reason },
    filtered_for: { diet: filteredFor.diet, allergens: filteredFor.allergens },
    hidden: { total: result.hidden.total, diet: result.hidden.diet, allergen: result.hidden.allergen },
    total_dishes: result.total_dishes,
    offset: result.offset,
    limit: result.limit,
    next_offset: result.next_offset,
    dishes: result.dishes.map(toDish),
    empty_reason: result.empty_reason,
  };
}

function menuDishText(d: DishOutput): string {
  const jain = d.jain_friendly ? ", jain" : "";
  const contains = d.allergens.length > 0 ? `, contains ${d.allergens.join(", ")}` : "";
  return `${d.id} ${d.name} ${formatRupees(d.price)} (${d.veg_type}${jain}, spice ${d.spice_level}${contains}) ETA ${d.eta_minutes} min`;
}

export function menuText(output: MenuOutput): string {
  const r = output.restaurant;
  const canOrder = output.ordering.can_order
    ? "You can order here."
    : `Cannot order here: ${output.ordering.reason ?? output.ordering.code}`;
  const lines = [`${r.id} ${r.name} (${r.city}, ${openText(r.is_open)}). ${canOrder}`];

  if (output.dishes.length === 0) {
    lines.push(output.empty_reason ?? "No more dishes.");
    return lines.join("\n");
  }
  lines.push(
    `Showing ${output.offset + 1} to ${output.offset + output.dishes.length} of ${output.total_dishes} dishes that fit the user's diet and allergens (${output.hidden.total} hidden).`,
  );
  for (const dish of output.dishes) lines.push(menuDishText(dish));
  if (output.next_offset !== null) lines.push(`More: call again with offset ${output.next_offset}.`);
  return lines.join("\n");
}

// ---------- add_to_cart and view_cart ----------

export function toCartOutput(cart: CartView): CartOutput {
  return {
    restaurant: cart.restaurant
      ? {
          id: cart.restaurant.id,
          name: cart.restaurant.name,
          city: cart.restaurant.city,
          is_open: cart.restaurant.is_open,
        }
      : null,
    items: cart.items.map(toLine),
    item_count: cart.item_count,
    total: cart.total,
    eta_minutes: cart.eta_minutes,
    default_budget: cart.default_budget,
    over_budget: cart.over_budget,
    budget_message: cart.budget_message,
  };
}

export function cartText(output: CartOutput): string {
  if (output.restaurant === null || output.items.length === 0) return "The cart is empty.";
  const lines = [`Cart from ${output.restaurant.name} (${output.restaurant.id}):`];
  for (const line of output.items) lines.push(lineText(line));
  lines.push(`Total ${formatRupees(output.total)}. ETA ${output.eta_minutes} min.`);
  if (output.over_budget && output.budget_message !== null) lines.push(overBudgetLine(output.budget_message));
  return lines.join("\n");
}

// ---------- preview_order ----------

export function toPreviewOutput(preview: OrderPreviewJson): PreviewOutput {
  return {
    confirmation_id: preview.confirmation_id,
    expires_at: preview.expires_at,
    expires_in_seconds: preview.expires_in_seconds,
    restaurant: { id: preview.restaurant.id, name: preview.restaurant.name },
    items: preview.items.map(toLine),
    total: preview.total,
    delivery_address: {
      line: preview.delivery_address.line,
      lat: preview.delivery_address.lat,
      lng: preview.delivery_address.lng,
    },
    eta_minutes: preview.eta_minutes,
    warnings: preview.warnings.map((warning) => ({ code: warning.code, message: warning.message })),
    requires_extra_confirmation: preview.requires_extra_confirmation,
    default_budget: preview.default_budget,
    over_budget: preview.over_budget,
    budget_message: preview.budget_message,
  };
}

export function previewText(output: PreviewOutput): string {
  const lines = [`Preview for ${output.restaurant.name} (${output.restaurant.id}):`];
  for (const line of output.items) lines.push(lineText(line));
  lines.push(
    `Total ${formatRupees(output.total)}. Deliver to ${output.delivery_address.line}. ETA ${output.eta_minutes} min.`,
  );
  // The OVER_BUDGET warning has the same text as budget_message, so it is written once, below.
  for (const warning of output.warnings) {
    if (warning.code !== "OVER_BUDGET") lines.push(warning.message);
  }
  if (output.over_budget && output.budget_message !== null) lines.push(overBudgetLine(output.budget_message));
  lines.push(`Confirmation id ${output.confirmation_id}, valid until ${output.expires_at}, once.`);
  lines.push("Show this preview to the user and wait for a clear yes before place_order.");
  return lines.join("\n");
}

// ---------- place_order, track_order and cancel_order ----------

export function toOrderOutput(order: OrderJson): OrderOutput {
  return {
    order_id: order.order_id,
    status: order.status,
    can_cancel: order.can_cancel,
    restaurant: { id: order.restaurant.id, name: order.restaurant.name },
    items: order.items.map(toLine),
    total: order.total,
    delivery_address: {
      line: order.delivery_address.line,
      lat: order.delivery_address.lat,
      lng: order.delivery_address.lng,
    },
    eta_minutes: order.eta_minutes,
    placed_at: order.placed_at,
    delivered_by: order.delivered_by,
    cancelled_at: order.cancelled_at,
    timeline: order.timeline.map((stage) => ({ status: stage.status, at: stage.at })),
    demo_speed: order.demo_speed,
    demo_note: order.demo_note,
  };
}

export function orderText(output: OrderOutput): string {
  const cancel = output.can_cancel ? "It can still be cancelled." : "It can no longer be cancelled.";
  const demo = output.demo_note === null ? "" : `\n${output.demo_note}`;
  return (
    `Order ${output.order_id} from ${output.restaurant.name}: ${output.status}. ` +
    `Total ${formatRupees(output.total)}. Promised by ${output.delivered_by}.\n${cancel}${demo}`
  );
}
