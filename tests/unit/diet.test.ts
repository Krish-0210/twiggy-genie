import { describe, expect, test } from "vitest";
import type { Diet } from "@/server/domain/constants";
import {
  checkDish,
  dietErrorMessage,
  dishFitsDiet,
  filterDishesForProfile,
  normalizeDiet,
  stricterDiet,
  type DishRuleFields,
} from "@/server/domain/diet";

const vegJain: DishRuleFields = { vegType: "veg", jainFriendly: true, allergens: [] };
const vegNotJain: DishRuleFields = { vegType: "veg", jainFriendly: false, allergens: [] };
const eggDish: DishRuleFields = { vegType: "egg", jainFriendly: false, allergens: [] };
const nonvegDish: DishRuleFields = { vegType: "nonveg", jainFriendly: false, allergens: [] };

describe("dishFitsDiet", () => {
  // Every diet against every kind of dish: 10 of the 16 combinations are allowed.
  const table: [Diet, DishRuleFields, boolean][] = [
    ["nonveg", vegJain, true],
    ["nonveg", vegNotJain, true],
    ["nonveg", eggDish, true],
    ["nonveg", nonvegDish, true],
    ["eggetarian", vegJain, true],
    ["eggetarian", vegNotJain, true],
    ["eggetarian", eggDish, true],
    ["eggetarian", nonvegDish, false],
    ["veg", vegJain, true],
    ["veg", vegNotJain, true],
    ["veg", eggDish, false],
    ["veg", nonvegDish, false],
    ["jain", vegJain, true],
    ["jain", vegNotJain, false],
    ["jain", eggDish, false],
    ["jain", nonvegDish, false],
  ];

  test.each(table)("diet %s, dish %o -> %s", (diet, dish, expected) => {
    expect(dishFitsDiet(dish, diet)).toBe(expected);
  });

  test("the table allows 10 of 16 combinations", () => {
    expect(table.filter((row) => row[2]).length).toBe(10);
  });

  test("jain needs veg AND jain friendly", () => {
    expect(dishFitsDiet({ vegType: "veg", jainFriendly: false }, "jain")).toBe(false);
    // These dishes do not exist in the data, but the rule must not rely on that.
    expect(dishFitsDiet({ vegType: "egg", jainFriendly: true }, "jain")).toBe(false);
    expect(dishFitsDiet({ vegType: "nonveg", jainFriendly: true }, "jain")).toBe(false);
  });
});

describe("stricterDiet", () => {
  test("returns the stricter diet in either argument order", () => {
    expect(stricterDiet("veg", "jain")).toBe("jain");
    expect(stricterDiet("jain", "veg")).toBe("jain");
    expect(stricterDiet("nonveg", "eggetarian")).toBe("eggetarian");
    expect(stricterDiet("eggetarian", "nonveg")).toBe("eggetarian");
    expect(stricterDiet("veg", "veg")).toBe("veg");
  });
});

describe("normalizeDiet", () => {
  test("ignores case and spaces", () => {
    expect(normalizeDiet(" JAIN ")).toBe("jain");
    expect(normalizeDiet("Eggetarian")).toBe("eggetarian");
  });

  test("accepts vegetarian for veg", () => {
    expect(normalizeDiet("Vegetarian")).toBe("veg");
  });

  test("accepts common spellings of nonveg", () => {
    for (const input of [
      "non-veg",
      "Non Veg",
      "NON_VEG",
      "non vegetarian",
      "Non-Vegetarian",
      "nonvegetarian",
    ]) {
      expect(normalizeDiet(input)).toBe("nonveg");
    }
  });

  test("accepts eggitarian for eggetarian", () => {
    expect(normalizeDiet("eggitarian")).toBe("eggetarian");
  });

  test("rejects vegan and unknown diets", () => {
    expect(normalizeDiet("vegan")).toBeNull();
    expect(normalizeDiet(" VEGAN ")).toBeNull();
    expect(normalizeDiet("pescatarian")).toBeNull();
  });
});

describe("dietErrorMessage", () => {
  test("explains why vegan is not supported", () => {
    const message = dietErrorMessage("Vegan");
    expect(message).toContain("dairy");
    expect(message).toContain('diet "veg" with allergens ["dairy"]');
  });

  test("names the unknown value and lists accepted diets", () => {
    const message = dietErrorMessage("pescatarian");
    expect(message).toContain('"pescatarian"');
    expect(message).toContain("veg, jain, eggetarian, nonveg");
  });
});

describe("checkDish allergens", () => {
  const vegProfile = { diet: "veg" as const, allergens: ["peanut" as const] };

  test("no overlap passes", () => {
    const dish: DishRuleFields = { vegType: "veg", jainFriendly: false, allergens: ["dairy"] };
    expect(checkDish(dish, vegProfile).ok).toBe(true);
  });

  test("one overlap fails with a reason", () => {
    const dish: DishRuleFields = { vegType: "veg", jainFriendly: false, allergens: ["peanut"] };
    const check = checkDish(dish, vegProfile);
    expect(check.ok).toBe(false);
    expect(check.breaksDiet).toBe(false);
    expect(check.reasons).toEqual(["contains peanut"]);
  });

  test("lists every overlapping allergen", () => {
    const dish: DishRuleFields = {
      vegType: "veg",
      jainFriendly: false,
      allergens: ["dairy", "peanut", "gluten"],
    };
    const check = checkDish(dish, { diet: "nonveg", allergens: ["peanut", "dairy"] });
    expect(check.allergenConflicts).toEqual(["dairy", "peanut"]);
    expect(check.reasons).toEqual(["contains dairy", "contains peanut"]);
  });

  test("an egg dish is blocked for an egg allergy even if its list is empty", () => {
    const check = checkDish(eggDish, { diet: "nonveg", allergens: ["egg"] });
    expect(check.ok).toBe(false);
    expect(check.allergenConflicts).toEqual(["egg"]);
  });

  test("an eggetarian with an egg allergy gets veg dishes but not egg dishes", () => {
    const profile = { diet: "eggetarian" as const, allergens: ["egg" as const] };
    expect(checkDish(eggDish, profile).ok).toBe(false);
    expect(checkDish(vegNotJain, profile).ok).toBe(true);
  });

  test("a diet and an allergen failure give two reasons", () => {
    const dish: DishRuleFields = { vegType: "nonveg", jainFriendly: false, allergens: ["peanut"] };
    const check = checkDish(dish, vegProfile);
    expect(check.ok).toBe(false);
    expect(check.breaksDiet).toBe(true);
    expect(check.allergenConflicts).toEqual(["peanut"]);
    expect(check.reasons).toEqual(["not suitable for veg diet", "contains peanut"]);
  });
});

describe("filterDishesForProfile", () => {
  test("hides unsuitable dishes and counts each reason", () => {
    const dishes: (DishRuleFields & { id: string })[] = [
      { id: "D1", vegType: "veg", jainFriendly: false, allergens: [] }, // ok
      { id: "D2", vegType: "nonveg", jainFriendly: false, allergens: [] }, // diet only
      { id: "D3", vegType: "veg", jainFriendly: false, allergens: ["peanut"] }, // allergen only
      { id: "D4", vegType: "nonveg", jainFriendly: false, allergens: ["peanut"] }, // both
      { id: "D5", vegType: "egg", jainFriendly: false, allergens: [] }, // diet only
    ];

    const result = filterDishesForProfile(dishes, { diet: "veg", allergens: ["peanut"] });

    expect(result.visible.map((dish) => dish.id)).toEqual(["D1"]);
    expect(result.hidden).toEqual({ total: 4, diet: 3, allergen: 2 });
  });
});

describe("inherited object keys are not diets", () => {
  test.each(["constructor", "toString", "__proto__", "valueOf"])("%s gives null", (input) => {
    expect(normalizeDiet(input)).toBeNull();
  });
});
