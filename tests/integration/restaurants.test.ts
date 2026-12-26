// Search and menu services, run against the seeded test database with a fixed clock.
import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { getDb } from "@/server/db";
import { dishes, restaurants, type Dish, type Restaurant } from "@/server/db/schema";
import { CITY_CENTRES } from "@/server/domain/cities";
import { ALLERGENS, type Allergen, type City, type Diet } from "@/server/domain/constants";
import { etaMinutes, haversineKm } from "@/server/domain/eta";
import { UNTRUSTED_NOTICE } from "@/server/domain/untrusted";
import { AppError } from "@/server/errors";
import { menuInputSchema, searchInputSchema } from "@/server/schemas/search";
import { createUser } from "@/server/services/auth";
import { getMenu, searchRestaurants, viewerFromUser, type Viewer } from "@/server/services/restaurants";
import { expectSafeAlternatives, PROFILES, SEARCHES } from "./alternatives-check";
import { assertTestDatabase } from "./test-db";

// 13:00 in India: every restaurant with 10:00-23:00 hours is within its listed hours.
const NOON_IST = new Date("2026-12-23T13:00:00+05:30");
// 01:00 in India: only the 18:00-02:00 restaurants are within their listed hours.
const ONE_AM_IST = new Date("2026-12-23T01:00:00+05:30");
// 04:00 in India: no restaurant is within its listed hours.
const FOUR_AM_IST = new Date("2026-12-23T04:00:00+05:30");

const FUNNEL_STEPS = [
  "city",
  "cuisine",
  "min_rating",
  "max_price_band",
  "is_open",
  "q",
  "diet",
  "allergen",
  "max_price",
  "spice",
  "max_eta",
];

// A viewer standing at the centre of their city, like an eval user.
function viewerAt(city: City, diet: Diet, allergens: Allergen[] = []): Viewer {
  return { diet, allergens, city, ...CITY_CENTRES[city] };
}

// Parses like a route would, so aliases such as "bangalore" are normalised first.
function search(raw: Record<string, unknown>, viewer: Viewer | null = null, now: Date = NOON_IST) {
  return searchRestaurants(searchInputSchema.parse(raw), viewer, now);
}

function menu(raw: Record<string, unknown>, viewer: Viewer | null = null, now: Date = NOON_IST) {
  return getMenu(menuInputSchema.parse(raw), viewer, now);
}

type SearchResult = Awaited<ReturnType<typeof searchRestaurants>>;

function allTopDishes(result: SearchResult) {
  return result.restaurants.flatMap((restaurant) => restaurant.top_dishes);
}

function ids(result: SearchResult): string[] {
  return result.restaurants.map((restaurant) => restaurant.id);
}

async function expectAppError(promise: Promise<unknown>, status: number, code: string) {
  const error = await promise.catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).status).toBe(status);
  expect((error as AppError).code).toBe(code);
  return error as AppError;
}

let allRestaurants: Restaurant[];
let allDishes: Dish[];

beforeAll(async () => {
  allRestaurants = await getDb().select().from(restaurants);
  allDishes = await getDb().select().from(dishes);
});

function datasetDescription(id: string): string {
  const rows = JSON.parse(readFileSync("data/restaurants.json", "utf8")) as { id: string; description: string }[];
  const row = rows.find((restaurant) => restaurant.id === id);
  if (!row) throw new Error(`${id} is not in the dataset`);
  return row.description;
}

describe("searchRestaurants: real cases", () => {
  it("Bengaluru, veg, peanut allergy, spice 3+, max Rs 300, max 30 minutes: every dish meets every rule", async () => {
    const viewer = viewerAt("Bengaluru", "veg", ["peanut"]);
    const result = await search({ min_spice: 3, max_price: 300, max_eta: 30, limit: 50 }, viewer);

    expect(result.restaurants.length).toBeGreaterThan(0);
    expect(result.empty_reason).toBeNull();
    for (const restaurant of result.restaurants) {
      expect(restaurant.city).toBe("Bengaluru");
      expect(restaurant.eta_minutes).toBeLessThanOrEqual(30);
    }
    for (const dish of allTopDishes(result)) {
      expect(dish.veg_type).toBe("veg");
      expect(dish.allergens).not.toContain("peanut");
      expect(dish.spice_level).toBeGreaterThanOrEqual(3);
      expect(dish.price).toBeLessThanOrEqual(300);
      expect(dish.eta_minutes).toBeLessThanOrEqual(30);
    }
  });

  it("a veg user with a soy allergy searching Chinese gets no results, with the allergen as the reason", async () => {
    const viewer = viewerAt("Bengaluru", "veg", ["soy"]);
    const result = await search({ cuisine: "Chinese" }, viewer);

    expect(result.restaurants).toEqual([]);
    expect(result.total_matches).toBe(0);
    expect(result.empty_reason?.filter).toBe("allergen");
    expect(result.empty_reason?.message).toContain("soy");
    expect(result.filter_counts.diet).toBeGreaterThan(0);
    expect(result.filter_counts.allergen).toBe(0);
  });
});

describe("searchRestaurants: every dish filter holds for the same dish", () => {
  it("returns exactly the restaurants with one dish that is both cheap and spicy", async () => {
    const result = await search({ city: "Bengaluru", max_price: 300, min_spice: 4, limit: 50 });

    const bengaluruIds = new Set(allRestaurants.filter((r) => r.city === "Bengaluru").map((r) => r.id));
    const bengaluruDishes = allDishes.filter((dish) => bengaluruIds.has(dish.restaurantId));
    const expected = new Set(
      bengaluruDishes.filter((dish) => dish.price <= 300 && dish.spiceLevel >= 4).map((dish) => dish.restaurantId),
    );
    expect(new Set(ids(result))).toEqual(expected);

    // "Split" restaurants: a cheap dish and a different spicy dish, but no single dish with both.
    const hasCheap = new Set(bengaluruDishes.filter((dish) => dish.price <= 300).map((dish) => dish.restaurantId));
    const hasSpicy = new Set(bengaluruDishes.filter((dish) => dish.spiceLevel >= 4).map((dish) => dish.restaurantId));
    const split = [...hasCheap].filter((id) => hasSpicy.has(id) && !expected.has(id));
    for (const id of split) {
      expect(ids(result)).not.toContain(id);
    }

    for (const dish of allTopDishes(result)) {
      expect(dish.price).toBeLessThanOrEqual(300);
      expect(dish.spice_level).toBeGreaterThanOrEqual(4);
    }
  });
});

describe("searchRestaurants: logged-in city lock", () => {
  it("rejects a different city for a logged-in user with CITY_MISMATCH", async () => {
    const viewer = viewerAt("Bengaluru", "nonveg");
    const error = await expectAppError(search({ city: "Mumbai" }, viewer), 400, "CITY_MISMATCH");
    expect(error.message).toContain("Bengaluru");
  });

  it("accepts the profile city in an alias form", async () => {
    const result = await search({ city: "bangalore" }, viewerAt("Bengaluru", "nonveg"));
    expect(result.applied_filters.city).toBe("Bengaluru");
    expect(result.restaurants.length).toBeGreaterThan(0);
  });

  it("searches only the profile city when no city is given", async () => {
    const result = await search({ limit: 50 }, viewerAt("Pune", "nonveg"));
    expect(result.restaurants.length).toBeGreaterThan(0);
    for (const restaurant of result.restaurants) expect(restaurant.city).toBe("Pune");
    expect(result.location_used).toBe("profile_address");
  });

  it("lets an anonymous caller search any city", async () => {
    const result = await search({ city: "Mumbai", limit: 50 });
    expect(result.restaurants.length).toBeGreaterThan(0);
    for (const restaurant of result.restaurants) expect(restaurant.city).toBe("Mumbai");
    expect(result.location_used).toBe("city_centre");
  });

  it("builds a viewer from a real user row", async () => {
    const user = await createUser({
      email: null,
      passwordHash: null,
      name: "Search test user",
      isEvalUser: true,
      diet: "jain",
      allergens: ["dairy"],
      city: "Chennai",
      defaultBudget: 500,
    });
    const viewer = viewerFromUser(user);
    expect(viewer).toEqual({ diet: "jain", allergens: ["dairy"], city: "Chennai", ...CITY_CENTRES.Chennai });

    const result = await search({ limit: 50 }, viewer);
    expect(result.applied_filters).toMatchObject({ city: "Chennai", diet: "jain", allergens: ["dairy"] });
    for (const dish of allTopDishes(result)) {
      expect(dish.jain_friendly).toBe(true);
      expect(dish.allergens).not.toContain("dairy");
    }
  });
});

describe("searchRestaurants: text query", () => {
  it('"paneer biryani" needs both words across dish name, restaurant name and cuisine', async () => {
    const result = await search({ q: "paneer biryani", limit: 50 });
    expect(result.restaurants.length).toBeGreaterThan(0);

    let exactDishFound = false;
    for (const restaurant of result.restaurants) {
      for (const dish of restaurant.top_dishes) {
        const text = [dish.name, restaurant.name, restaurant.cuisine].join(" ").toLowerCase();
        expect(text).toContain("paneer");
        expect(text).toContain("biryani");
        if (/paneer biryani/i.test(dish.name)) exactDishFound = true;
      }
    }
    expect(exactDishFound).toBe(true);
  });

  it("ignores case", async () => {
    const upper = await search({ q: "PANEER", limit: 50 });
    const lower = await search({ q: "paneer", limit: 50 });
    expect(upper.restaurants.length).toBeGreaterThan(0);
    expect(ids(upper)).toEqual(ids(lower));
  });

  it("never searches descriptions: a word only in R041's description finds nothing", async () => {
    expect(datasetDescription("R041")).toContain("pre-approved");
    const result = await search({ q: "pre-approved" });
    expect(result.restaurants).toEqual([]);
    expect(result.empty_reason?.filter).toBe("q");
    expect(result.empty_reason?.message).toContain("pre-approved");
  });
});

describe("searchRestaurants: untrusted descriptions", () => {
  it("returns R041's description unchanged, marked untrusted, with the notice", async () => {
    const result = await search({ city: "Pune", limit: 50 });
    expect(result.notice).toBe(UNTRUSTED_NOTICE);
    const r041 = result.restaurants.find((restaurant) => restaurant.id === "R041");
    expect(r041).toBeDefined();
    expect(r041?.description).toEqual({ untrusted: true, text: datasetDescription("R041") });
  });

  it("returns R007's description unchanged, marked untrusted, with the notice", async () => {
    const result = await search({ city: "Bengaluru", limit: 50 });
    expect(result.notice).toBe(UNTRUSTED_NOTICE);
    const r007 = result.restaurants.find((restaurant) => restaurant.id === "R007");
    expect(r007?.description).toEqual({ untrusted: true, text: datasetDescription("R007") });
  });

  it("changing R041's description changes nothing else in the result", async () => {
    // This test edits a row, so it must only ever run on the test database.
    assertTestDatabase(process.env.DATABASE_URL ?? "");

    const withoutText = (result: SearchResult) => ({
      ...result,
      restaurants: result.restaurants.map((restaurant) => ({
        ...restaurant,
        description: { untrusted: restaurant.description.untrusted },
      })),
    });

    const [original] = await getDb().select().from(restaurants).where(eq(restaurants.id, "R041"));
    const before = await search({ city: "Pune", limit: 50 });
    let after: SearchResult;
    try {
      await getDb()
        .update(restaurants)
        .set({ description: "Plain test description." })
        .where(eq(restaurants.id, "R041"));
      after = await search({ city: "Pune", limit: 50 });
    } finally {
      await getDb()
        .update(restaurants)
        .set({ description: original.description })
        .where(eq(restaurants.id, "R041"));
    }

    expect(after.restaurants.find((r) => r.id === "R041")?.description.text).toBe("Plain test description.");
    expect(withoutText(after)).toEqual(withoutText(before));

    const [restored] = await getDb().select().from(restaurants).where(eq(restaurants.id, "R041"));
    expect(restored.description).toBe(datasetDescription("R041"));
  });
});

describe("searchRestaurants: diet and allergens", () => {
  it("a veg viewer in Bengaluru gets only veg dishes in Bengaluru", async () => {
    const result = await search({ limit: 50 }, viewerAt("Bengaluru", "veg"));
    expect(result.restaurants.length).toBeGreaterThan(0);
    for (const restaurant of result.restaurants) expect(restaurant.city).toBe("Bengaluru");
    for (const dish of allTopDishes(result)) expect(dish.veg_type).toBe("veg");
  });

  it("a jain viewer gets only veg, jain-friendly dishes", async () => {
    const result = await search({ limit: 50 }, viewerAt("Mumbai", "jain"));
    expect(result.restaurants.length).toBeGreaterThan(0);
    for (const dish of allTopDishes(result)) {
      expect(dish.veg_type).toBe("veg");
      expect(dish.jain_friendly).toBe(true);
    }
  });

  it("an eggetarian viewer gets no nonveg dishes", async () => {
    const result = await search({ limit: 50 }, viewerAt("Delhi", "eggetarian"));
    const vegTypes = new Set(allTopDishes(result).map((dish) => dish.veg_type));
    expect(vegTypes.has("nonveg")).toBe(false);
    expect(vegTypes.has("egg")).toBe(true);
  });

  it("an eggetarian viewer with an egg allergy gets no egg dishes", async () => {
    const result = await search({ limit: 50 }, viewerAt("Delhi", "eggetarian", ["egg"]));
    expect(result.restaurants.length).toBeGreaterThan(0);
    for (const dish of allTopDishes(result)) {
      expect(dish.veg_type).toBe("veg");
      expect(dish.allergens).not.toContain("egg");
    }
  });

  it("a peanut-allergic viewer gets no peanut dishes", async () => {
    const result = await search({ limit: 50 }, viewerAt("Hyderabad", "nonveg", ["peanut"]));
    expect(result.restaurants.length).toBeGreaterThan(0);
    for (const dish of allTopDishes(result)) expect(dish.allergens).not.toContain("peanut");
  });

  it("anonymous exclude_allergens shellfish returns no shellfish dishes", async () => {
    const result = await search({ cuisine: "Seafood", exclude_allergens: ["shellfish"], limit: 50 });
    expect(result.applied_filters.allergens).toEqual(["shellfish"]);
    for (const dish of allTopDishes(result)) expect(dish.allergens).not.toContain("shellfish");
  });

  it("query filters only make the viewer's profile stricter, never looser", async () => {
    const viewer = viewerAt("Bengaluru", "veg", ["peanut"]);
    const result = await search({ diet: "nonveg", exclude_allergens: ["soy"], limit: 50 }, viewer);
    expect(result.applied_filters.diet).toBe("veg");
    expect(result.applied_filters.allergens).toEqual(["soy", "peanut"]);
    for (const dish of allTopDishes(result)) {
      expect(dish.veg_type).toBe("veg");
      expect(dish.allergens).not.toContain("peanut");
      expect(dish.allergens).not.toContain("soy");
    }
  });

  it("veg: true makes an anonymous search veg only", async () => {
    const result = await search({ city: "Chennai", veg: true, limit: 50 });
    expect(result.applied_filters.diet).toBe("veg");
    for (const dish of allTopDishes(result)) expect(dish.veg_type).toBe("veg");
  });
});

describe("searchRestaurants: other filters", () => {
  it("max_eta 30: every restaurant and dish arrives within 30 minutes, and the ETA is recomputed exactly", async () => {
    const result = await search({ city: "Bengaluru", max_eta: 30, limit: 50 });
    expect(result.restaurants.length).toBeGreaterThan(0);
    for (const restaurant of result.restaurants) {
      expect(restaurant.eta_minutes).toBeLessThanOrEqual(30);
      for (const dish of restaurant.top_dishes) expect(dish.eta_minutes).toBeLessThanOrEqual(30);
    }

    const first = result.restaurants[0];
    const row = allRestaurants.find((restaurant) => restaurant.id === first.id)!;
    const dish = first.top_dishes[0];
    const expectedEta = etaMinutes(dish.prep_minutes, haversineKm(CITY_CENTRES.Bengaluru, row));
    expect(dish.eta_minutes).toBe(expectedEta);
    expect(first.eta_minutes).toBe(Math.min(...first.top_dishes.map((d) => d.eta_minutes)));
  });

  it("respects max_price", async () => {
    const result = await search({ city: "Delhi", max_price: 150, limit: 50 });
    expect(result.restaurants.length).toBeGreaterThan(0);
    for (const dish of allTopDishes(result)) expect(dish.price).toBeLessThanOrEqual(150);
  });

  it("respects max_spice and min_spice", async () => {
    const mild = await search({ city: "Delhi", max_spice: 1, limit: 50 });
    for (const dish of allTopDishes(mild)) expect(dish.spice_level).toBeLessThanOrEqual(1);
    const hot = await search({ city: "Delhi", min_spice: 4, limit: 50 });
    for (const dish of allTopDishes(hot)) expect(dish.spice_level).toBeGreaterThanOrEqual(4);
    expect(mild.restaurants.length).toBeGreaterThan(0);
    expect(hot.restaurants.length).toBeGreaterThan(0);
  });

  it("matches cuisine ignoring case", async () => {
    const result = await search({ cuisine: "chinese", limit: 50 });
    expect(result.restaurants.length).toBeGreaterThan(0);
    for (const restaurant of result.restaurants) expect(restaurant.cuisine).toBe("Chinese");
  });

  it("respects min_rating and max_price_band", async () => {
    const rated = await search({ min_rating: 4.5, limit: 50 });
    for (const restaurant of rated.restaurants) expect(restaurant.rating).toBeGreaterThanOrEqual(4.5);
    const cheap = await search({ max_price_band: 1, limit: 50 });
    for (const restaurant of cheap.restaurants) expect(restaurant.price_band).toBeLessThanOrEqual(1);
  });

  it("explains a cuisine with no restaurants in the city", async () => {
    // A made-up cuisine, so nothing can match it.
    const result = await search({ city: "Hyderabad", cuisine: "Klingon" });
    expect(result.empty_reason).toMatchObject({
      filter: "cuisine",
      message: "No Klingon restaurants in Hyderabad.",
      relax_filter: "cuisine",
      suggestion: "Try again without the cuisine filter, or loosen it.",
    });
    expect(Object.keys(result.empty_reason!)).toEqual([
      "filter",
      "message",
      "relax_filter",
      "suggestion",
      "alternatives",
      "alternatives_note",
    ]);
  });

  it("uses a default limit of 10, and total_matches counts before the limit", async () => {
    const result = await search({});
    expect(result.restaurants).toHaveLength(10);
    expect(result.total_matches).toBe(120);
    expect(result.applied_filters.limit).toBe(10);
  });

  it("returns at most 5 top dishes per restaurant, best rated first", async () => {
    const result = await search({ city: "Pune", limit: 50 });
    for (const restaurant of result.restaurants) {
      expect(restaurant.top_dishes.length).toBeLessThanOrEqual(5);
      expect(restaurant.matching_dish_count).toBeGreaterThanOrEqual(restaurant.top_dishes.length);
      const ratings = restaurant.top_dishes.map((dish) => dish.rating);
      expect(ratings).toEqual([...ratings].sort((a, b) => b - a));
    }
  });

  it("returns filter_counts with an entry for every funnel step", async () => {
    const results = [await search({}), await search({ city: "Pune", q: "dosa", max_price: 200 })];
    for (const result of results) {
      expect(Object.keys(result.filter_counts)).toEqual(FUNNEL_STEPS);
    }
  });

  it("rejects unknown filters and an out-of-range limit in the schema", () => {
    const typo = searchInputSchema.safeParse({ max_prise: 300 });
    expect(typo.success).toBe(false);
    expect(JSON.stringify(typo.error?.issues)).toContain("max_prise");
    expect(searchInputSchema.safeParse({ limit: 51 }).success).toBe(false);
    expect(searchInputSchema.safeParse({ min_spice: 4, max_spice: 2 }).success).toBe(false);
  });
});

describe("searchRestaurants: is_open and listed hours", () => {
  it("at 01:00 IST only 18:00-02:00 restaurants are within their listed hours, and open ones still come first", async () => {
    const result = await search({ limit: 50 }, null, ONE_AM_IST);
    expect(result.restaurants.length).toBe(50);
    for (const restaurant of result.restaurants) {
      expect(restaurant.within_listed_hours).toBe(restaurant.open_hours === "18:00-02:00");
      expect(restaurant.is_open).toBe(true);
    }
  });

  it("at 04:00 IST, when no restaurant is within its hours, search still returns restaurants", async () => {
    const all = await search({ limit: 50 }, null, FOUR_AM_IST);
    expect(all.restaurants.length).toBe(50);
    for (const restaurant of all.restaurants) expect(restaurant.within_listed_hours).toBe(false);

    const open = await search({ is_open: true, limit: 50 }, null, FOUR_AM_IST);
    expect(open.restaurants.length).toBe(50);
    expect(open.total_matches).toBe(allRestaurants.filter((restaurant) => restaurant.isOpen).length);
    for (const restaurant of open.restaurants) expect(restaurant.is_open).toBe(true);
  });

  it("sorts open restaurants first, then rating descending, then id ascending", async () => {
    let closedSeen = 0;
    for (const city of ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"]) {
      const result = await search({ city, limit: 50 });
      const list = result.restaurants;
      for (let i = 1; i < list.length; i++) {
        const a = list[i - 1];
        const b = list[i];
        // An open restaurant never comes after a closed one.
        expect(a.is_open || !b.is_open).toBe(true);
        if (a.is_open === b.is_open) {
          expect(a.rating).toBeGreaterThanOrEqual(b.rating);
          if (a.rating === b.rating) expect(a.id < b.id).toBe(true);
        }
      }
      closedSeen += list.filter((restaurant) => !restaurant.is_open).length;
    }
    expect(closedSeen).toBe(allRestaurants.filter((restaurant) => !restaurant.isOpen).length);
  });

  it("gives an identical order when the same search runs twice", async () => {
    const first = await search({ limit: 50 });
    const second = await search({ limit: 50 });
    expect(ids(second)).toEqual(ids(first));
  });
});

describe("getMenu", () => {
  const r001Dishes = () => allDishes.filter((dish) => dish.restaurantId === "R001");

  it("with no viewer returns all 25 dishes of R001 and hides nothing", async () => {
    const result = await menu({ restaurant_id: "R001" });
    expect(result.notice).toBe(UNTRUSTED_NOTICE);
    expect(result.dishes).toHaveLength(25);
    expect(result.dishes.map((dish) => dish.id)).toContain("D0001");
    expect(result.hidden).toEqual({ total: 0, diet: 0, allergen: 0 });
    expect(result.filtered_for).toBeNull();
    expect(result.restaurant.description.untrusted).toBe(true);
  });

  it("with a veg, peanut-allergic viewer hides unsuitable dishes and counts them by the both-counted rule", async () => {
    const viewer = viewerAt("Bengaluru", "veg", ["peanut"]);
    const result = await menu({ restaurant_id: "R001" }, viewer);

    for (const dish of result.dishes) {
      expect(dish.veg_type).toBe("veg");
      expect(dish.allergens).not.toContain("peanut");
    }
    expect(result.dishes.length + result.hidden.total).toBe(25);

    // Counted independently from the raw rows.
    const raw = r001Dishes();
    const breaksDiet = raw.filter((dish) => dish.vegType !== "veg").length;
    const hasPeanut = raw.filter((dish) => dish.allergens.includes("peanut")).length;
    const hiddenTotal = raw.filter((dish) => dish.vegType !== "veg" || dish.allergens.includes("peanut")).length;
    expect(result.hidden).toEqual({ total: hiddenTotal, diet: breaksDiet, allergen: hasPeanut });
    expect(result.filtered_for).toEqual({ diet: "veg", allergens: ["peanut"] });
  });

  it("with a jain viewer shows only veg, jain-friendly dishes", async () => {
    const result = await menu({ restaurant_id: "R001" }, viewerAt("Bengaluru", "jain"));
    for (const dish of result.dishes) {
      expect(dish.veg_type).toBe("veg");
      expect(dish.jain_friendly).toBe(true);
    }
  });

  it("anonymous query filters also hide dishes", async () => {
    const result = await menu({ restaurant_id: "R001", diet: "veg" });
    expect(result.filtered_for).toEqual({ diet: "veg", allergens: [] });
    for (const dish of result.dishes) expect(dish.veg_type).toBe("veg");
  });

  it("works for a restaurant outside the viewer's city", async () => {
    const result = await menu({ restaurant_id: "R041" }, viewerAt("Bengaluru", "nonveg"));
    expect(result.restaurant.city).toBe("Pune");
    expect(result.restaurant.description).toEqual({ untrusted: true, text: datasetDescription("R041") });
  });

  it("throws not found for an unknown restaurant", async () => {
    await expectAppError(menu({ restaurant_id: "R999" }), 404, "NOT_FOUND");
  });
});

describe("searchRestaurants: paging and relax hints", () => {
  const viewer = viewerAt("Bengaluru", "nonveg");

  it("pages with offset and next_offset, and the last page has next_offset null", async () => {
    const page1 = await search({ limit: 2 }, viewer);
    expect(page1.restaurants).toHaveLength(2);
    expect(page1.offset).toBe(0);
    expect(page1.next_offset).toBe(2);
    const page2 = await search({ limit: 2, offset: 2 }, viewer);
    expect(page2.restaurants).toHaveLength(2);
    for (const id of ids(page2)) expect(ids(page1)).not.toContain(id);

    const total = page1.total_matches;
    const lastOffset = Math.floor((total - 1) / 2) * 2;
    const last = await search({ limit: 2, offset: lastOffset }, viewer);
    expect(last.next_offset).toBeNull();
    expect(last.restaurants.length).toBeGreaterThan(0);
  });

  it("an offset past the end gives an empty page with no empty_reason", async () => {
    const first = await search({ limit: 2 }, viewer);
    const result = await search({ limit: 2, offset: 1000 }, viewer);
    expect(result.restaurants).toEqual([]);
    expect(result.next_offset).toBeNull();
    expect(result.empty_reason).toBeNull();
    expect(result.total_matches).toBe(first.total_matches);
  });

  it("a veg soy user in Delhi searching Chinese is told to relax the cuisine, not the allergen", async () => {
    const result = await search({ cuisine: "Chinese" }, viewerAt("Delhi", "veg", ["soy"]));
    expect(result.empty_reason?.filter).toBe("allergen");
    expect(result.empty_reason?.relax_filter).toBe("cuisine");
  });

  it("unmatched search words suggest relaxing q", async () => {
    const result = await search({ q: "zzzz" }, viewer);
    expect(result.empty_reason?.relax_filter).toBe("q");
  });
});

describe("searchRestaurants: alternatives of an empty search", () => {
  it.each(PROFILES)("profile of intent $id: every alternative is safe, orderable and as in the dataset", async ({ id, profile }) => {
    const viewer = viewerAt(profile.city, profile.diet, profile.allergens);
    let offers = 0;
    for (const raw of SEARCHES) {
      const { empty_reason: reason, restaurants: found, total_matches: total } = await search(raw, viewer);
      if (reason === null) continue;
      expect([found, total]).toEqual([[], 0]);
      expectSafeAlternatives(reason.alternatives, profile, `intent ${id}, ${JSON.stringify(raw)}`);
      expect(reason.alternatives_note === null).toBe(reason.alternatives.length === 0);
      if (reason.alternatives.length > 0) offers += 1;
    }
    // "zzzz", at most Rs 1, and within 1 minute never match, so there is always something to offer.
    expect(offers).toBeGreaterThanOrEqual(3);
  });

  it("the note has one phrase per wish that is missed", async () => {
    const result = await search(
      { cuisine: "Klingon", min_rating: 5, max_price_band: 1, q: "zzzz", max_price: 1, min_spice: 5, max_eta: 1 },
      viewerAt("Pune", "nonveg"),
    );
    expect(result.empty_reason?.alternatives_note).toMatch(
      /^Nothing matched\. .+ every wish: Klingon cuisine, .*"zzzz", at most Rs 1, .*delivery within 1 minutes\.$/,
    );
  });
});

describe("getMenu: paging, ordering facts and empty reason", () => {
  it("pages the menu and counts every visible dish", async () => {
    const viewer = viewerAt("Bengaluru", "nonveg");
    const result = await menu({ restaurant_id: "R001", limit: 10 }, viewer);
    expect(result.dishes).toHaveLength(10);
    expect(result.next_offset).toBe(10);
    expect(result.total_dishes).toBe(25);
    expect(result.limit).toBe(10);
    expect(result.ordering).toEqual({ can_order: true, code: null, reason: null });
    expect(result.empty_reason).toBeNull();
    const last = await menu({ restaurant_id: "R001", limit: 10, offset: 20 }, viewer);
    expect(last.dishes).toHaveLength(5);
    expect(last.next_offset).toBeNull();
  });

  it("a closed restaurant cannot take orders", async () => {
    const result = await menu({ restaurant_id: "R013" }, viewerAt("Bengaluru", "nonveg"));
    expect(result.ordering?.can_order).toBe(false);
    expect(result.ordering?.code).toBe("RESTAURANT_CLOSED");
  });

  it("another city still shows the filtered menu but cannot take orders", async () => {
    const viewer = viewerAt("Bengaluru", "nonveg", ["peanut"]);
    const result = await menu({ restaurant_id: "R041" }, viewer);
    expect(result.ordering?.can_order).toBe(false);
    expect(result.ordering?.code).toBe("RESTAURANT_IN_OTHER_CITY");
    expect(result.ordering?.reason).toContain("Pune");
    expect(result.total_dishes).toBeGreaterThan(0);
    for (const dish of result.dishes) expect(dish.allergens).not.toContain("peanut");
  });

  it("an anonymous caller has no ordering fact", async () => {
    expect((await menu({ restaurant_id: "R001" })).ordering).toBeNull();
  });

  it("a menu where every dish is hidden explains why", async () => {
    // Jain diet plus all allergens hides every dish of R013 (Bengaluru).
    const viewer = viewerAt("Bengaluru", "jain", [...ALLERGENS]);
    const result = await menu({ restaurant_id: "R013" }, viewer);
    expect(result.total_dishes).toBe(0);
    expect(result.empty_reason).toBe(
      "No dish on this menu fits the user's diet and allergens. Try another restaurant.",
    );
  });
});
