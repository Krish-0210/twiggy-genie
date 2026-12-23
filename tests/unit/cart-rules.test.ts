import { describe, expect, test } from "vitest";
import { dishRefusal, nextQuantity } from "@/server/domain/cart-rules";

const dish = {
  id: "D0001",
  name: "Masala Dosa",
  vegType: "veg" as const,
  jainFriendly: true,
  allergens: [] as ("peanut" | "gluten" | "egg")[],
};
const restaurant = { id: "R001", name: "Chaat Hub 1", city: "Bengaluru" as const, isOpen: true };
const user = { city: "Bengaluru" as const, diet: "nonveg" as const, allergens: [] as ("peanut" | "gluten" | "egg")[] };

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
