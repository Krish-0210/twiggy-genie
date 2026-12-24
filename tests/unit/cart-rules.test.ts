import { describe, expect, test } from "vitest";
import { cartLineRefusal, dishRefusal, nextQuantity, restaurantRefusal } from "@/server/domain/cart-rules";

const dish = {
  id: "D0001",
  name: "Masala Dosa",
  vegType: "veg" as const,
  jainFriendly: true,
  allergens: [] as ("peanut" | "gluten" | "egg")[],
};
const restaurant = { id: "R001", name: "Chaat Hub 1", city: "Bengaluru" as const, isOpen: true };
const user = { city: "Bengaluru" as const, diet: "nonveg" as const, allergens: [] as ("peanut" | "gluten" | "egg")[] };

describe("restaurantRefusal", () => {
  test("city comes first, then closed, then null", () => {
    const both = { ...restaurant, city: "Pune" as const, isOpen: false };
    expect(restaurantRefusal(both, user)?.code).toBe("RESTAURANT_IN_OTHER_CITY");
    expect(restaurantRefusal({ ...restaurant, isOpen: false }, user)?.code).toBe("RESTAURANT_CLOSED");
    expect(restaurantRefusal(restaurant, user)).toBeNull();
  });
});

describe("dishRefusal", () => {
  test("an ok dish gives null", () => {
    expect(dishRefusal(dish, restaurant, user)).toBeNull();
  });

  test("another city", () => {
    const result = dishRefusal(dish, { ...restaurant, city: "Pune" }, user);
    expect(result?.code).toBe("RESTAURANT_IN_OTHER_CITY");
    expect(result?.message).toContain("R001");
  });

  test("closed restaurant", () => {
    expect(dishRefusal(dish, { ...restaurant, isOpen: false }, user)?.code).toBe("RESTAURANT_CLOSED");
  });

  test("allergen", () => {
    const result = dishRefusal({ ...dish, allergens: ["peanut"] }, restaurant, { ...user, allergens: ["peanut"] });
    expect(result?.code).toBe("DISH_CONTAINS_ALLERGEN");
    expect(result?.message).toContain("D0001");
  });

  test("diet", () => {
    const result = dishRefusal({ ...dish, vegType: "nonveg" }, restaurant, { ...user, diet: "veg" });
    expect(result?.code).toBe("DISH_BREAKS_DIET");
  });

  test("jain user and a veg dish that is not jain friendly", () => {
    const result = dishRefusal({ ...dish, jainFriendly: false }, restaurant, { ...user, diet: "jain" });
    expect(result?.code).toBe("DISH_BREAKS_DIET");
  });

  test("city is checked before open", () => {
    const result = dishRefusal(dish, { ...restaurant, city: "Pune", isOpen: false }, user);
    expect(result?.code).toBe("RESTAURANT_IN_OTHER_CITY");
  });

  test("open is checked before allergen", () => {
    const result = dishRefusal({ ...dish, allergens: ["peanut"] }, { ...restaurant, isOpen: false }, {
      ...user,
      allergens: ["peanut"],
    });
    expect(result?.code).toBe("RESTAURANT_CLOSED");
  });

  test("a dish breaking both allergen and diet gives the allergen code and lists both reasons", () => {
    const result = dishRefusal({ ...dish, vegType: "nonveg", allergens: ["peanut"] }, restaurant, {
      ...user,
      diet: "veg",
      allergens: ["peanut"],
    });
    expect(result?.code).toBe("DISH_CONTAINS_ALLERGEN");
    expect(result?.message).toContain("not suitable for veg diet");
    expect(result?.message).toContain("contains peanut");
  });

  test("an egg dish with an empty allergen list is refused for an egg-allergic user", () => {
    const result = dishRefusal({ ...dish, vegType: "egg", allergens: [] }, restaurant, { ...user, allergens: ["egg"] });
    expect(result?.code).toBe("DISH_CONTAINS_ALLERGEN");
  });
});

describe("nextQuantity", () => {
  test("add 1 to 0 gives 1", () => {
    expect(nextQuantity("add", 0, 1)).toEqual({ ok: true, quantity: 1 });
  });

  test("add up to exactly 20 is ok, 21 is refused", () => {
    expect(nextQuantity("add", 15, 5)).toEqual({ ok: true, quantity: 20 });
    expect(nextQuantity("add", 15, 6).ok).toBe(false);
    expect(nextQuantity("add", 0, 21).ok).toBe(false);
  });

  test("add 0, -1 and 1.5 are refused", () => {
    expect(nextQuantity("add", 1, 0).ok).toBe(false);
    expect(nextQuantity("add", 1, -1).ok).toBe(false);
    expect(nextQuantity("add", 1, 1.5).ok).toBe(false);
  });

  test("set 0 removes, set 20 is ok, set 21 and -1 are refused", () => {
    expect(nextQuantity("set", 5, 0)).toEqual({ ok: true, quantity: 0 });
    expect(nextQuantity("set", 5, 20)).toEqual({ ok: true, quantity: 20 });
    expect(nextQuantity("set", 5, 21).ok).toBe(false);
    expect(nextQuantity("set", 5, -1).ok).toBe(false);
  });
});

describe("cartLineRefusal", () => {
  // Builds the refusal with dishRefusal, as the preview and place order do.
  function lineRefusal(
    lineDish: Parameters<typeof dishRefusal>[0],
    lineRestaurant: Parameters<typeof dishRefusal>[1],
    lineUser: Parameters<typeof dishRefusal>[2],
  ) {
    const refusal = dishRefusal(lineDish, lineRestaurant, lineUser);
    if (refusal === null) throw new Error("expected a refusal");
    return cartLineRefusal(lineDish, refusal);
  }

  function expectNamesDish(result: { message: string; nextStep: string }) {
    expect(result.message).toContain("Masala Dosa");
    expect(result.message).toContain("D0001");
    expect(result.nextStep).toContain("D0001");
    expect(result.nextStep).toContain("quantity 0");
  }

  test("allergen: names the dish and the allergen", () => {
    const result = lineRefusal({ ...dish, allergens: ["gluten"] }, restaurant, { ...user, allergens: ["gluten"] });
    expect(result.code).toBe("DISH_CONTAINS_ALLERGEN");
    expect(result.message).toContain("contains gluten");
    expectNamesDish(result);
  });

  test("diet: names the dish and the diet", () => {
    const result = lineRefusal({ ...dish, vegType: "nonveg" }, restaurant, { ...user, diet: "veg" });
    expect(result.code).toBe("DISH_BREAKS_DIET");
    expect(result.message).toContain("not suitable for veg diet");
    expectNamesDish(result);
  });

  test("closed restaurant: names the dish and says the restaurant is not taking orders", () => {
    const result = lineRefusal(dish, { ...restaurant, isOpen: false }, user);
    expect(result.code).toBe("RESTAURANT_CLOSED");
    expect(result.message).toContain("not taking orders");
    expect(result.message).toContain("R001");
    expectNamesDish(result);
  });

  test("other city: names the dish and the restaurant's city", () => {
    const result = lineRefusal(dish, { ...restaurant, city: "Pune" }, user);
    expect(result.code).toBe("RESTAURANT_IN_OTHER_CITY");
    expect(result.message).toContain("is in Pune");
    expectNamesDish(result);
  });

  test("the next step says to remove the dish with quantity 0 and preview again", () => {
    const result = lineRefusal(dish, { ...restaurant, isOpen: false }, user);
    expect(result.nextStep).toBe(
      'Remove Masala Dosa (D0001) from the cart (mode "set", quantity 0), then preview again.',
    );
  });
});
