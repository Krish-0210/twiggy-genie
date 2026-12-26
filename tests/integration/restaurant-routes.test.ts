// Search and menu routes, called directly with the seeded test database.
import { describe, expect, it } from "vitest";
import { GET as menuRoute } from "@/app/api/restaurants/[id]/menu/route";
import { GET as searchRoute } from "@/app/api/restaurants/route";
import { POST as evalTokenRoute } from "@/app/api/eval/token/route";
import { jsonRequest } from "./helpers";

type DishJson = { id: string; price: number; veg_type: string; jain_friendly: boolean; allergens: string[] };
type RestaurantJson = { city: string; is_open: boolean; top_dishes: DishJson[] };

async function search(query: string, token?: string) {
  const response = await searchRoute(jsonRequest(`/api/restaurants${query}`, { method: "GET", token }));
  return { status: response.status, json: await response.json() };
}

async function menu(id: string, query = "", token?: string) {
  const response = await menuRoute(jsonRequest(`/api/restaurants/${id}/menu${query}`, { method: "GET", token }), {
    params: Promise.resolve({ id }),
  });
  return { status: response.status, json: await response.json() };
}

async function tokenFor(body: unknown): Promise<string> {
  const response = await evalTokenRoute(jsonRequest("/api/eval/token", { body }));
  return (await response.json()).token;
}

function allDishes(json: { restaurants: RestaurantJson[] }): DishJson[] {
  return json.restaurants.flatMap((restaurant) => restaurant.top_dishes);
}

describe("GET /api/restaurants", () => {
  it("anonymous search respects city, veg and max_price", async () => {
    const { status, json } = await search("?city=Pune&veg=true&max_price=200");
    expect(status).toBe(200);
    expect(json.restaurants.length).toBeGreaterThan(0);
    for (const restaurant of json.restaurants) expect(restaurant.city).toBe("Pune");
    for (const dish of allDishes(json)) {
      expect(dish.veg_type).toBe("veg");
      expect(dish.price).toBeLessThanOrEqual(200);
    }
  });

  it("veg=false does not restrict anything", async () => {
    const { json } = await search("?city=Pune&veg=false");
    expect(allDishes(json).some((dish) => dish.veg_type !== "veg")).toBe(true);
  });

  it("rejects max_eta=abc and veg=maybe with 400", async () => {
    expect((await search("?max_eta=abc")).status).toBe(400);
    expect((await search("?veg=maybe")).status).toBe(400);
  });

  it("pages with offset, and rejects a bad offset with 400", async () => {
    expect((await search("?offset=-1")).status).toBe(400);
    expect((await search("?offset=abc")).status).toBe(400);
    const { status, json } = await search("?offset=2&limit=2");
    expect(status).toBe(200);
    expect(json.offset).toBe(2);
    expect(json.restaurants).toHaveLength(2);
  });

  it("rejects an unknown query key and names it", async () => {
    const { status, json } = await search("?max_prise=300");
    expect(status).toBe(400);
    expect(json.error.message).toContain("max_prise");
  });

  it("uses the profile city and jain diet for a logged-in user", async () => {
    const token = await tokenFor({ diet: "jain", city: "Mumbai", allergens: [] });
    const { status, json } = await search("", token);
    expect(status).toBe(200);
    expect(json.location_used).toBe("profile_address");
    expect(json.restaurants.length).toBeGreaterThan(0);
    for (const restaurant of json.restaurants) expect(restaurant.city).toBe("Mumbai");
    for (const dish of allDishes(json)) expect(dish.jain_friendly).toBe(true);
  });

  it("refuses another city for a logged-in user but accepts a city alias", async () => {
    const token = await tokenFor({ diet: "jain", city: "Mumbai", allergens: [] });
    const other = await search("?city=Delhi", token);
    expect(other.status).toBe(400);
    expect(other.json.error.code).toBe("CITY_MISMATCH");
    expect((await search("?city=bombay", token)).status).toBe(200);
  });

  it("returns an empty list with a reason for a veg soy user searching Chinese", async () => {
    const token = await tokenFor({ diet: "veg", city: "Bengaluru", allergens: ["soy"] });
    const { status, json } = await search("?cuisine=Chinese", token);
    expect(status).toBe(200);
    expect(json.restaurants).toEqual([]);
    expect(json.empty_reason).toBeTruthy();
    expect(json.filter_counts).toBeTruthy();
  });

  it("offers dishes when nothing matches, and keeps the price limit where it can", async () => {
    const profile = { diet: "veg", allergens: ["tree_nut"] };
    type Offer = { price: number; not_met: string[] };
    const offersIn = async (city: string) => {
      const token = await tokenFor({ ...profile, city });
      const { status, json } = await search("?q=dessert&max_price=150", token);
      expect(status).toBe(200);
      expect([json.restaurants, json.total_matches]).toEqual([[], 0]);
      expect(json.empty_reason.alternatives).toHaveLength(3);
      expect(JSON.stringify(json.empty_reason)).not.toMatch(/description|untrusted|favourites in/);
      return { offers: json.empty_reason.alternatives as Offer[], note: json.empty_reason.alternatives_note as string };
    };

    const mumbai = await offersIn("Mumbai");
    for (const offer of mumbai.offers) {
      expect(offer.price).toBeLessThanOrEqual(150);
      expect(offer.not_met).toEqual(["q"]);
    }
    expect(mumbai.note).toMatch(/every wish: "dessert"\.$/);

    const hyderabad = await offersIn("Hyderabad");
    for (const offer of hyderabad.offers) {
      expect(offer.price).toBeGreaterThan(150);
      expect(offer.not_met).toEqual(["q", "max_price"]);
    }
    const prices = hyderabad.offers.map((offer) => offer.price);
    expect(prices).toEqual([...prices].sort((a, b) => a - b));
    expect(hyderabad.note).toMatch(/every wish: "dessert", at most Rs 150\.$/);
  });

  it("offers dishes to an anonymous caller too, from open restaurants only", async () => {
    const { status, json } = await search("?city=Delhi&cuisine=Chinese&exclude_allergens=soy&veg=true");
    expect(status).toBe(200);
    expect(json.restaurants).toEqual([]);
    expect(json.empty_reason.alternatives).toHaveLength(3);
    for (const offer of json.empty_reason.alternatives) {
      expect(offer).toMatchObject({ veg_type: "veg", restaurant: { city: "Delhi" }, not_met: ["cuisine"] });
      expect(offer.allergens).not.toContain("soy");
    }
  });

  it("a search with results has no empty_reason, so no alternatives", async () => {
    const { json } = await search("?city=Pune&veg=true&max_price=200");
    expect(json.empty_reason).toBeNull();
    expect(JSON.stringify(json)).not.toContain("alternatives");
  });

  it("does not let query params loosen the token's diet", async () => {
    const token = await tokenFor({ diet: "veg", city: "Bengaluru", allergens: [] });
    const { json } = await search("?diet=nonveg", token);
    expect(json.restaurants.length).toBeGreaterThan(0);
    for (const dish of allDishes(json)) expect(dish.veg_type).toBe("veg");
  });

  it("rejects an invalid Bearer token with 401", async () => {
    expect((await search("", "tg_not-a-real-token")).status).toBe(401);
  });

  it("normalises city and allergen names", async () => {
    const { status, json } = await search("?city=bangalore&exclude_allergens=Nuts,soya");
    expect(status).toBe(200);
    expect(json.applied_filters.city).toBe("Bengaluru");
    for (const dish of allDishes(json)) {
      for (const allergen of ["peanut", "tree_nut", "soy"]) expect(dish.allergens).not.toContain(allergen);
    }
  });

  it("rejects an unknown allergen and names it", async () => {
    const { status, json } = await search("?exclude_allergens=kiwi");
    expect(status).toBe(400);
    expect(json.error.message).toContain("kiwi");
  });

  it("is_open=true returns only open restaurants, and no open_now key exists", async () => {
    const { json } = await search("?is_open=true");
    expect(json.restaurants.length).toBeGreaterThan(0);
    for (const restaurant of json.restaurants) expect(restaurant.is_open).toBe(true);
    expect(JSON.stringify(json)).not.toContain("open_now");
  });
});

describe("GET /api/restaurants/[id]/menu", () => {
  it("returns the full menu to an anonymous caller", async () => {
    const { status, json } = await menu("R001");
    expect(status).toBe(200);
    expect(json.dishes).toHaveLength(25);
    expect(json.hidden.total).toBe(0);
  });

  it("hides dishes for a veg peanut-allergic user", async () => {
    const token = await tokenFor({ diet: "veg", allergens: ["peanut"], city: "Bengaluru" });
    const { status, json } = await menu("R001", "", token);
    expect(status).toBe(200);
    for (const dish of json.dishes as DishJson[]) {
      expect(dish.veg_type).toBe("veg");
      expect(dish.allergens).not.toContain("peanut");
    }
    expect(json.hidden).toHaveProperty("total");
    expect(json.hidden).toHaveProperty("diet");
    expect(json.hidden).toHaveProperty("allergen");
    expect(json.dishes.length + json.hidden.total).toBe(25);
  });

  it("returns 404 for an unknown restaurant and 400 for a bad id", async () => {
    expect((await menu("R999")).status).toBe(404);
    expect((await menu("xyz")).status).toBe(400);
  });

  it("rejects a menu limit of 0 and pages with offset", async () => {
    expect((await menu("R001", "?limit=0")).status).toBe(400);
    const { status, json } = await menu("R001", "?limit=5&offset=5");
    expect(status).toBe(200);
    expect(json.dishes).toHaveLength(5);
    expect(json.next_offset).toBe(10);
  });

  it("rejects an unknown query key", async () => {
    const { status, json } = await menu("R001", "?foo=1");
    expect(status).toBe(400);
    expect(json.error.message).toContain("foo");
  });
});
