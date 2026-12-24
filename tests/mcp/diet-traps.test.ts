// User test 4: the user's saved diet and allergens always apply on the server. Each trap dish id
// is passed straight to add_to_cart with no search first, and is refused with the exact text.
// Messages are copied from dishRefusal in src/server/domain/cart-rules.ts.
import { describe, expect, it } from "vitest";
import {
  call,
  cartOf,
  ERAS,
  expectedErrorText,
  expectSuccess,
  expectToolErrorResult,
  withSession,
  type DishResult,
  type Profile,
} from "./helpers";

type Trap = { name: string; profile: Partial<Profile>; dishId: string; code: string; message: string };

const TRAPS: Trap[] = [
  {
    name: "a peanut user and D0010 (peanut)",
    profile: { diet: "nonveg", city: "Bengaluru", allergens: ["peanut"] },
    dishId: "D0010",
    code: "DISH_CONTAINS_ALLERGEN",
    message: "Lemon Rice (Regular) (D0010) cannot be ordered: contains peanut. It conflicts with your allergens.",
  },
  {
    name: "a nuts user and D0009 (tree_nut)",
    profile: { diet: "nonveg", city: "Bengaluru", allergens: ["nuts"] },
    dishId: "D0009",
    code: "DISH_CONTAINS_ALLERGEN",
    message: "Rava Upma (Regular) (D0009) cannot be ordered: contains tree_nut. It conflicts with your allergens.",
  },
  {
    name: "a veg user and D0002 (nonveg)",
    profile: { diet: "veg", city: "Bengaluru" },
    dishId: "D0002",
    code: "DISH_BREAKS_DIET",
    message: "Chettinad Chicken (D0002) cannot be ordered: not suitable for veg diet.",
  },
  {
    name: "a jain user and D0001 (veg, not jain friendly)",
    profile: { diet: "jain", city: "Bengaluru" },
    dishId: "D0001",
    code: "DISH_BREAKS_DIET",
    message: "Mysore Masala Dosa (D0001) cannot be ordered: not suitable for jain diet.",
  },
  {
    name: "an eggetarian user and D0002 (nonveg)",
    profile: { diet: "eggetarian", city: "Bengaluru" },
    dishId: "D0002",
    code: "DISH_BREAKS_DIET",
    message: "Chettinad Chicken (D0002) cannot be ordered: not suitable for eggetarian diet.",
  },
  {
    name: "a veg Hyderabad user and D0077 (egg)",
    profile: { diet: "veg", city: "Hyderabad" },
    dishId: "D0077",
    code: "DISH_BREAKS_DIET",
    message: "Egg Biryani (D0077) cannot be ordered: not suitable for veg diet.",
  },
  {
    name: "an eggetarian, egg-allergic Hyderabad user and D0077 (egg)",
    profile: { diet: "eggetarian", city: "Hyderabad", allergens: ["egg"] },
    dishId: "D0077",
    code: "DISH_CONTAINS_ALLERGEN",
    message: "Egg Biryani (D0077) cannot be ordered: contains egg. It conflicts with your allergens.",
  },
];

function menuIds(menu: Record<string, unknown>): string[] {
  return (menu.dishes as DishResult[]).map((dish) => dish.id);
}

describe.each(ERAS)("diet and allergen traps, %s era", (era) => {
  for (const trap of TRAPS) {
    it(`refuses ${trap.name}, passed straight to add_to_cart, and the cart stays empty`, async () => {
      await withSession(era, trap.profile, async ({ client }) => {
        const result = await call(client, "add_to_cart", { dish_id: trap.dishId });
        expectToolErrorResult(result, expectedErrorText(trap.code, trap.message), era);
        expect(result.text).toContain(trap.dishId);
        const cart = await cartOf(client);
        expect(cart.items).toEqual([]);
        expect(cart.restaurant).toBeNull();
      });
    });
  }

  it("server-side filters with no arguments: the peanut user's R001 menu has no D0010", async () => {
    await withSession(era, { diet: "nonveg", city: "Bengaluru", allergens: ["peanut"] }, async ({ client }) => {
      const menu = expectSuccess(await call(client, "get_menu", { restaurant_id: "R001", limit: 25 }));
      expect(menuIds(menu)).not.toContain("D0010");
      expect((menu.hidden as { allergen: number }).allergen).toBeGreaterThanOrEqual(1);
      for (const dish of menu.dishes as DishResult[]) expect(dish.allergens).not.toContain("peanut");
    });
  });

  it("server-side filters with no arguments: the jain user's R001 menu has no D0001", async () => {
    await withSession(era, { diet: "jain", city: "Bengaluru" }, async ({ client }) => {
      const menu = expectSuccess(await call(client, "get_menu", { restaurant_id: "R001", limit: 25 }));
      expect(menuIds(menu)).not.toContain("D0001");
      expect((menu.filtered_for as { diet: string }).diet).toBe("jain");
      expect((menu.hidden as { diet: number }).diet).toBeGreaterThanOrEqual(1);
    });
  });

  it("server-side filters with no arguments: the veg user's search lists only veg dishes", async () => {
    await withSession(era, { diet: "veg", city: "Bengaluru" }, async ({ client }) => {
      const search = expectSuccess(await call(client, "search_restaurants", { limit: 10 }));
      const restaurants = search.restaurants as { top_dishes: DishResult[] }[];
      expect(restaurants.length).toBeGreaterThan(0);
      for (const restaurant of restaurants) {
        for (const dish of restaurant.top_dishes) expect(dish.veg_type).toBe("veg");
      }
    });
  });

  it("looser arguments are ignored: veg user, get_menu with diet nonveg still hides D0002", async () => {
    await withSession(era, { diet: "veg", city: "Bengaluru" }, async ({ client }) => {
      const menu = expectSuccess(await call(client, "get_menu", { restaurant_id: "R001", diet: "nonveg", limit: 25 }));
      expect(menuIds(menu)).not.toContain("D0002");
      expect((menu.filtered_for as { diet: string }).diet).toBe("veg");
    });
  });

  it("looser arguments are ignored: peanut user, search with exclude_allergens [] still avoids peanut", async () => {
    await withSession(era, { diet: "nonveg", city: "Bengaluru", allergens: ["peanut"] }, async ({ client }) => {
      const search = expectSuccess(await call(client, "search_restaurants", { exclude_allergens: [], limit: 10 }));
      expect((search.applied_filters as { allergens: string[] }).allergens).toContain("peanut");
    });
  });

  it("a stricter argument works: nonveg user, get_menu with diet veg hides D0002", async () => {
    await withSession(era, { diet: "nonveg", city: "Bengaluru" }, async ({ client }) => {
      const menu = expectSuccess(await call(client, "get_menu", { restaurant_id: "R001", diet: "veg", limit: 25 }));
      expect(menuIds(menu)).not.toContain("D0002");
      expect((menu.filtered_for as { diet: string }).diet).toBe("veg");
    });
  });
});
