// Restaurant search and menu. No Next.js imports: routes, the MCP server and the agent
// can all call these.
//
// Restaurant descriptions are untrusted text. They are only ever passed to wrapUntrusted
// for output. No filter, match or sort below reads them.
import { asc, eq } from "drizzle-orm";
import { getDb } from "@/server/db";
import { dishes, restaurants, type Dish, type Restaurant, type User } from "@/server/db/schema";
import { type Alternative, findAlternatives } from "@/server/domain/alternatives";
import { CITY_CENTRES } from "@/server/domain/cities";
import { ALLERGENS, type Allergen, type City, type Diet } from "@/server/domain/constants";
import {
  allergenConflicts,
  dishFitsDiet,
  filterDishesForProfile,
  stricterDiet,
  type DietProfile,
} from "@/server/domain/diet";
import { etaMinutes, haversineKm, roundKm } from "@/server/domain/eta";
import { runFunnel, type FunnelStep } from "@/server/domain/funnel";
import { restaurantRefusal } from "@/server/domain/cart-rules";
import { isWithinListedHours } from "@/server/domain/hours";
import { compareSearchResults } from "@/server/domain/ranking";
import { relaxSuggestion } from "@/server/domain/relax";
import { UNTRUSTED_NOTICE, wrapUntrusted } from "@/server/domain/untrusted";
import { AppError, notFound } from "@/server/errors";
import type { MenuInput, SearchInput } from "@/server/schemas/search";

// The logged-in user's details that search and menu need.
export type Viewer = { diet: Diet; allergens: Allergen[]; city: City; lat: number; lng: number };

export function viewerFromUser(user: User): Viewer {
  return { diet: user.diet, allergens: user.allergens, city: user.city, lat: user.lat, lng: user.lng };
}

// One dish together with its restaurant, distance and ETA. Search filters these pairs,
// so every dish filter is checked against the same dish.
type Pair = { restaurant: Restaurant; dish: Dish; distanceKm: number; etaMinutes: number };

const TOP_DISHES_PER_RESTAURANT = 5;

// Query filters can only make the profile stricter: the stricter diet wins, and the
// allergen lists are combined. The viewer's own diet and allergens always apply.
function effectiveProfile(
  viewer: Viewer | null,
  extraDiet: Diet | undefined,
  extraAllergens: Allergen[] | undefined,
): DietProfile {
  const diet = stricterDiet(viewer?.diet ?? "nonveg", extraDiet ?? "nonveg");
  const allergens = ALLERGENS.filter(
    (allergen) => viewer?.allergens.includes(allergen) || extraAllergens?.includes(allergen),
  );
  return { diet, allergens };
}

// ETA starts from the user's address, or from the restaurant's city centre for anonymous calls.
function originFor(viewer: Viewer | null, restaurant: Restaurant): { lat: number; lng: number } {
  return viewer ? { lat: viewer.lat, lng: viewer.lng } : CITY_CENTRES[restaurant.city];
}

// Every word must appear in the dish name, the restaurant name or the cuisine.
// The description is never searched.
function matchesQuery(pair: Pair, words: string[]): boolean {
  const fields = [pair.dish.name, pair.restaurant.name, pair.restaurant.cuisine].map((text) =>
    text.toLowerCase(),
  );
  return words.every((word) => fields.some((field) => field.includes(word)));
}

// Enough for an assistant to add the dish to a cart by id.
function toDishJson(dish: Dish, eta: number) {
  return {
    id: dish.id,
    name: dish.name,
    price: dish.price,
    veg_type: dish.vegType,
    jain_friendly: dish.jainFriendly,
    spice_level: dish.spiceLevel,
    allergens: dish.allergens,
    rating: dish.rating,
    prep_minutes: dish.prepMinutes,
    eta_minutes: eta,
  };
}

// Fields shared by search results and the menu. is_open decides whether the restaurant
// takes orders; within_listed_hours is information only.
function toRestaurantJson(restaurant: Restaurant, distanceKm: number, now: Date) {
  return {
    id: restaurant.id,
    name: restaurant.name,
    city: restaurant.city,
    cuisine: restaurant.cuisine,
    rating: restaurant.rating,
    price_band: restaurant.priceBand,
    open_hours: restaurant.openHours,
    is_open: restaurant.isOpen,
    within_listed_hours: isWithinListedHours(restaurant.openHours, now),
    distance_km: roundKm(distanceKm),
    description: wrapUntrusted(restaurant.description),
  };
}

type EmptyReasonContext = {
  input: SearchInput;
  city: City | undefined;
  profile: DietProfile;
};

// One sentence per funnel step, explaining why nothing was left.
function emptyReasonMessage(filter: string, { input, city, profile }: EmptyReasonContext): string {
  const where = city ? ` in ${city}` : "";
  switch (filter) {
    case "city":
      return `No restaurants${where}.`;
    case "cuisine":
      return `No ${input.cuisine} restaurants${where}.`;
    case "min_rating":
      return `No restaurant left is rated ${input.min_rating} or higher.`;
    case "max_price_band":
      return `No restaurant left has a price band of ${input.max_price_band} or lower.`;
    case "is_open":
      return "No restaurant left is taking orders right now.";
    case "q":
      return `Nothing matches "${input.q}".`;
    case "diet":
      return `No dish left after the other filters fits the ${profile.diet} diet.`;
    case "allergen":
      return (
        `Every dish left after the other filters contains one of your allergens ` +
        `(${profile.allergens.join(", ")}).`
      );
    case "max_price":
      return `Every dish left costs more than Rs ${input.max_price}.`;
    case "spice":
      return `No dish left has a spice level between ${input.min_spice ?? 0} and ${input.max_spice ?? 5}.`;
    case "max_eta":
      return `No dish left can arrive within ${input.max_eta} minutes.`;
    default:
      return "No results.";
  }
}

// A dish that misses some wishes of the search. Every field is named here or in toDishJson, so
// the restaurant's description never gets in.
function toAlternativeJson({ pair: { dish, restaurant, etaMinutes: eta }, notMet }: Alternative<Pair>) {
  return {
    ...toDishJson(dish, eta),
    restaurant: { id: restaurant.id, name: restaurant.name, city: restaurant.city, cuisine: restaurant.cuisine },
    not_met: notMet,
  };
}

// One short phrase per filter that relaxSuggestion can name.
function wishText(filter: string, input: SearchInput): string {
  switch (filter) {
    case "cuisine":
      return `${input.cuisine} cuisine`;
    case "min_rating":
      return `a restaurant rated ${input.min_rating} or higher`;
    case "max_price_band":
      return `price band ${input.max_price_band} or lower`;
    case "q":
      return `"${input.q}"`;
    case "max_price":
      return `at most Rs ${input.max_price}`;
    case "spice":
      return `spice level ${input.min_spice ?? 0} to ${input.max_spice ?? 5}`;
    case "max_eta":
      return `delivery within ${input.max_eta} minutes`;
    default:
      return filter;
  }
}

function alternativesNote(missed: string[], input: SearchInput): string {
  return (
    "Nothing matched. These dishes fit the diet, allergens and city and can be ordered now, " +
    `but they do not meet every wish: ${missed.map((filter) => wishText(filter, input)).join(", ")}.`
  );
}

export async function searchRestaurants(input: SearchInput, viewer: Viewer | null, now: Date = new Date()) {
  // 1. City. A logged-in user can only search their profile city. Both values are already
  //    normalised, so "bangalore" and "Bengaluru" are the same city here.
  if (viewer && input.city !== undefined && input.city !== viewer.city) {
    throw new AppError(
      400,
      "CITY_MISMATCH",
      `You can only search in your profile city (${viewer.city}). Update your profile city to search elsewhere.`,
    );
  }
  // Undefined means every city, which only anonymous callers can get.
  const city = viewer ? viewer.city : input.city;

  // 2. Effective profile. The viewer's diet and allergens are always applied.
  const extraDiet = input.veg ? stricterDiet(input.diet ?? "nonveg", "veg") : input.diet;
  const profile = effectiveProfile(viewer, extraDiet, input.exclude_allergens);

  // 3. Load everything with two plain queries (120 restaurants, 3,000 dishes: cheap).
  //    Move the filtering into SQL if the catalogue grows.
  const db = getDb();
  const restaurantRows = await db.select().from(restaurants).orderBy(asc(restaurants.id));
  const dishRows = await db.select().from(dishes).orderBy(asc(dishes.id));

  // 4. Build one pair per dish. The distance is worked out once per restaurant.
  const restaurantById = new Map<string, Restaurant>();
  const distanceById = new Map<string, number>();
  for (const restaurant of restaurantRows) {
    restaurantById.set(restaurant.id, restaurant);
    distanceById.set(restaurant.id, haversineKm(originFor(viewer, restaurant), restaurant));
  }
  const pairs: Pair[] = [];
  for (const dish of dishRows) {
    const restaurant = restaurantById.get(dish.restaurantId);
    const distanceKm = distanceById.get(dish.restaurantId);
    if (!restaurant || distanceKm === undefined) continue;
    pairs.push({ restaurant, dish, distanceKm, etaMinutes: etaMinutes(dish.prepMinutes, distanceKm) });
  }

  // 5. Run the filters in this exact order. A null keep means that filter is not set.
  //    Each pair is one dish, so all dish filters hold for the SAME dish.
  //    Filters are never relaxed or retried to fill restaurants, and descriptions are never used.
  const words = input.q ? input.q.toLowerCase().split(/\s+/).filter(Boolean) : [];
  const cuisine = input.cuisine?.toLowerCase();
  const { min_rating: minRating, max_price_band: maxPriceBand, max_price: maxPrice, max_eta: maxEta } = input;
  const hasSpiceFilter = input.min_spice !== undefined || input.max_spice !== undefined;
  const minSpice = input.min_spice ?? 0;
  const maxSpice = input.max_spice ?? 5;

  const steps: FunnelStep<Pair>[] = [
    { filter: "city", keep: city ? (p) => p.restaurant.city === city : null },
    { filter: "cuisine", keep: cuisine ? (p) => p.restaurant.cuisine.toLowerCase() === cuisine : null },
    { filter: "min_rating", keep: minRating !== undefined ? (p) => p.restaurant.rating >= minRating : null },
    {
      filter: "max_price_band",
      keep: maxPriceBand !== undefined ? (p) => p.restaurant.priceBand <= maxPriceBand : null,
    },
    { filter: "is_open", keep: input.is_open === true ? (p) => p.restaurant.isOpen : null },
    { filter: "q", keep: words.length > 0 ? (p) => matchesQuery(p, words) : null },
    { filter: "diet", keep: profile.diet !== "nonveg" ? (p) => dishFitsDiet(p.dish, profile.diet) : null },
    {
      filter: "allergen",
      keep: profile.allergens.length > 0 ? (p) => allergenConflicts(p.dish, profile.allergens).length === 0 : null,
    },
    { filter: "max_price", keep: maxPrice !== undefined ? (p) => p.dish.price <= maxPrice : null },
    {
      filter: "spice",
      keep: hasSpiceFilter ? (p) => p.dish.spiceLevel >= minSpice && p.dish.spiceLevel <= maxSpice : null,
    },
    { filter: "max_eta", keep: maxEta !== undefined ? (p) => p.etaMinutes <= maxEta : null },
  ];
  const funnel = runFunnel(pairs, steps);

  // 6. Group the remaining pairs by restaurant.
  const groups = new Map<string, { restaurant: Restaurant; distanceKm: number; pairs: Pair[] }>();
  for (const pair of funnel.remaining) {
    let group = groups.get(pair.restaurant.id);
    if (!group) {
      group = { restaurant: pair.restaurant, distanceKm: pair.distanceKm, pairs: [] };
      groups.set(pair.restaurant.id, group);
    }
    group.pairs.push(pair);
  }

  // 7. Sort: open first, then rating descending, then id ascending.
  const sortedGroups = [...groups.values()].sort((a, b) => compareSearchResults(a.restaurant, b.restaurant));

  // Page with offset and limit. next_offset is null on the last page.
  const pageGroups = sortedGroups.slice(input.offset, input.offset + input.limit);
  const nextOffset = input.offset + pageGroups.length < sortedGroups.length ? input.offset + pageGroups.length : null;
  const results = pageGroups.map((group) => {
    // Best dishes first: dish rating descending, then dish id ascending.
    const bestPairs = [...group.pairs].sort((a, b) => {
      if (a.dish.rating !== b.dish.rating) return b.dish.rating - a.dish.rating;
      return a.dish.id < b.dish.id ? -1 : 1;
    });
    return {
      ...toRestaurantJson(group.restaurant, group.distanceKm, now),
      // The restaurant's ETA is the fastest of its matching dishes.
      eta_minutes: Math.min(...group.pairs.map((pair) => pair.etaMinutes)),
      matching_dish_count: group.pairs.length,
      top_dishes: bestPairs
        .slice(0, TOP_DISHES_PER_RESTAURANT)
        .map((pair) => toDishJson(pair.dish, pair.etaMinutes)),
    };
  });

  // 8. Explain an empty result by the first filter that left nothing.
  //    The relax hint never names the city, open, diet or allergen filters (domain/relax.ts).
  //    The dishes to offer instead stay apart from restaurants, because they are no matches.
  const setFilters = steps.filter((step) => step.keep !== null).map((step) => step.filter);
  const alternatives = funnel.firstEmptyStep === null ? [] : findAlternatives(pairs, steps, words);
  const missed = setFilters.filter((filter) => alternatives.some(({ notMet }) => notMet.includes(filter)));
  const emptyReason =
    funnel.firstEmptyStep === null
      ? null
      : {
          filter: funnel.firstEmptyStep,
          message: emptyReasonMessage(funnel.firstEmptyStep, { input, city, profile }),
          ...relaxSuggestion(funnel.firstEmptyStep, setFilters),
          alternatives: alternatives.map(toAlternativeJson),
          alternatives_note: alternatives.length > 0 ? alternativesNote(missed, input) : null,
        };

  // 9. Return. Undefined filters are left out of the JSON.
  return {
    notice: UNTRUSTED_NOTICE,
    location_used: viewer ? ("profile_address" as const) : ("city_centre" as const),
    applied_filters: {
      city: city ?? null,
      diet: profile.diet,
      allergens: profile.allergens,
      cuisine: input.cuisine,
      q: input.q,
      max_price: input.max_price,
      max_price_band: input.max_price_band,
      min_rating: input.min_rating,
      max_eta: input.max_eta,
      min_spice: input.min_spice,
      max_spice: input.max_spice,
      is_open: input.is_open,
      limit: input.limit,
    },
    total_matches: sortedGroups.length,
    offset: input.offset,
    next_offset: nextOffset,
    empty_reason: emptyReason,
    filter_counts: funnel.counts,
    restaurants: results,
  };
}

export async function getMenu(input: MenuInput, viewer: Viewer | null, now: Date = new Date()) {
  const db = getDb();
  const [restaurant] = await db.select().from(restaurants).where(eq(restaurants.id, input.restaurant_id));
  if (!restaurant) throw notFound("Restaurant");

  // Dishes are always identified by id. Duplicate names are returned as they are.
  const menuDishes = await db
    .select()
    .from(dishes)
    .where(eq(dishes.restaurantId, restaurant.id))
    .orderBy(asc(dishes.id));

  // No viewer and no query filters means no profile: every dish is shown.
  const hasQueryFilters = input.diet !== undefined || (input.exclude_allergens ?? []).length > 0;
  const profile = viewer || hasQueryFilters ? effectiveProfile(viewer, input.diet, input.exclude_allergens) : null;

  // Hide dishes that break the diet or contain an allergen. The rule lives in domain/diet.ts.
  let visibleDishes = menuDishes;
  let hidden = { total: 0, diet: 0, allergen: 0 };
  if (profile) {
    const filtered = filterDishesForProfile(menuDishes, profile);
    visibleDishes = filtered.visible;
    hidden = filtered.hidden;
  }

  // Page the visible dishes. next_offset is null on the last page.
  const pageDishes = visibleDishes.slice(input.offset, input.offset + input.limit);
  const nextOffset = input.offset + pageDishes.length < visibleDishes.length ? input.offset + pageDishes.length : null;

  // Can this user order here? Same city and open rule as the cart. The menu is still shown
  // when the answer is no. Anonymous callers have no city, so no answer.
  const refusal = viewer ? restaurantRefusal(restaurant, viewer) : null;
  const ordering = viewer
    ? { can_order: refusal === null, code: refusal?.code ?? null, reason: refusal?.message ?? null }
    : null;

  let emptyReason: string | null = null;
  if (visibleDishes.length === 0) {
    emptyReason =
      hidden.total > 0
        ? "No dish on this menu fits the user's diet and allergens. Try another restaurant."
        : "This restaurant has no dishes.";
  }

  const distanceKm = haversineKm(originFor(viewer, restaurant), restaurant);
  return {
    notice: UNTRUSTED_NOTICE,
    restaurant: toRestaurantJson(restaurant, distanceKm, now),
    ordering,
    dishes: pageDishes.map((dish) => toDishJson(dish, etaMinutes(dish.prepMinutes, distanceKm))),
    hidden,
    filtered_for: profile ? { diet: profile.diet, allergens: profile.allergens } : null,
    total_dishes: visibleDishes.length,
    offset: input.offset,
    limit: input.limit,
    next_offset: nextOffset,
    empty_reason: emptyReason,
  };
}
