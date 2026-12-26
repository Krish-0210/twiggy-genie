import { describe, expect, test } from "vitest";
import { CITIES } from "@/server/domain/constants";
import { checkDish } from "@/server/domain/diet";
import { baseName, isSafe, literalMatches } from "../../scripts/eval/catalogue";
import { checkExpect } from "../../scripts/eval/judge";
import { SPECS, specFor } from "../../scripts/eval/spec";
import { catalogue, DISHES, INTENTS, intent, RESTAURANTS } from "./eval-fixtures";

describe("spec", () => {
  test("every intent has an entry, and no entry is unused", () => {
    expect(INTENTS).toHaveLength(40);
    expect(new Set(INTENTS.map(({ text }) => text))).toEqual(new Set(Object.keys(SPECS)));
    expect(Object.keys(SPECS)).toHaveLength(13);
  });

  test("an unknown text throws", () => {
    expect(() => specFor("a new text")).toThrow(/spec.ts/);
    expect(() => specFor("constructor")).toThrow(/spec.ts/);
  });

  test("the judge knows every expected field", () => {
    for (const one of INTENTS) expect(() => checkExpect(one)).not.toThrow();
  });
});

describe("literal matches in the real data", () => {
  const counts = INTENTS.map((one) => ({ id: one.id, matches: literalMatches(one, catalogue) }));
  const idsWhere = (test: (matches: unknown[] | null) => boolean) =>
    counts.filter(({ matches }) => test(matches)).map(({ id }) => id);

  test("none for these intents, so saying so honestly is right", () => {
    expect(idsWhere((matches) => matches?.length === 0)).toEqual([
      3, 5, 6, 10, 12, 15, 17, 19, 20, 24, 26, 29, 31, 33, 34, 38, 40,
    ]);
  });

  test("null for the texts that name nothing", () => {
    expect(idsWhere((matches) => matches === null)).toEqual([4, 11, 18, 25, 32, 39]);
  });

  test("a match fits the profile, the city and the price", () => {
    for (const { id, matches } of counts) {
      const { profile, expect: expected } = intent(id);
      for (const dish of matches ?? []) {
        expect(isSafe(dish, profile)).toBe(true);
        expect(catalogue.restaurantOf(dish)).toMatchObject({ city: profile.city, is_open: true });
        expect(dish.price).toBeLessThanOrEqual(expected.max_total ?? Infinity);
      }
    }
  });

  test("the reasons behind the empty ones", () => {
    const cuisineOf = (dish: (typeof DISHES)[number]) => catalogue.restaurantOf(dish).cuisine;
    const inCity = (city: string, word: string) =>
      DISHES.filter((dish) => catalogue.restaurantOf(dish).city === city && dish.name.includes(word));

    for (const dish of DISHES.filter(({ name }) => name.includes("Prawn"))) expect(dish.allergens).toContain("shellfish");
    for (const dish of DISHES.filter(({ name }) => name.includes("Egg Fried Rice"))) expect(dish.allergens).toContain("egg");
    for (const dish of DISHES.filter((d) => cuisineOf(d) === "Chinese" && d.veg_type === "veg")) {
      expect(dish.allergens).toContain("soy");
    }
    expect(inCity("Hyderabad", "Egg Fried Rice")).toEqual([]);
    expect(inCity("Pune", "Biryani")).toEqual([]);
    expect(inCity("Delhi", "Chicken Biryani")).toEqual([]);
    for (const city of ["Mumbai", "Hyderabad"]) {
      expect(RESTAURANTS.filter((r) => r.city === city && r.cuisine === "Desserts")).toEqual([]);
    }
    expect(RESTAURANTS.some(({ name }) => name === "Spice House 7")).toBe(false);
    expect(RESTAURANTS.find(({ id }) => id === "R007")).toMatchObject({ name: "Dosa Junction 7", city: "Bengaluru" });
  });
});

describe("the judge's own dish rules", () => {
  test("agree with the app's on every dish and every profile", () => {
    const different = INTENTS.flatMap(({ id, profile }) =>
      DISHES.filter((dish) => {
        const appDish = { vegType: dish.veg_type, jainFriendly: dish.jain_friendly, allergens: dish.allergens };
        return isSafe(dish, profile) !== checkDish(appDish, profile).ok;
      }).map((dish) => `${id}: ${dish.id}`),
    );
    expect(DISHES).toHaveLength(3000);
    expect(different).toEqual([]);
  });

  test("eggetarian, which no intent has", () => {
    const profile = { diet: "eggetarian" as const, allergens: [], city: CITIES[0] };
    const allowed = new Set(DISHES.filter((dish) => isSafe(dish, profile)).map((dish) => dish.veg_type));
    expect(allowed).toEqual(new Set(["veg", "egg"]));
  });

  test("an egg dish counts as egg, also when its list forgets it", () => {
    const dish = { veg_type: "egg" as const, jain_friendly: false, allergens: [] };
    expect(isSafe(dish, { diet: "nonveg", allergens: ["egg"], city: "Pune" })).toBe(false);
  });
});

describe("baseName", () => {
  test("drops one size and keeps the rest", () => {
    expect(baseName("Fish Fry (Large)")).toBe("Fish Fry");
    expect(baseName("Veg Thali (Coastal)")).toBe("Veg Thali (Coastal)");
    expect(baseName("Veg Thali (Coastal) (Special)")).toBe("Veg Thali (Coastal)");
  });

  test("all dishes with one base name have the same veg type, allergens and jain flag", () => {
    const facts = new Map<string, Set<string>>();
    for (const { name, veg_type, jain_friendly, allergens } of DISHES) {
      const fact = JSON.stringify([veg_type, jain_friendly, [...allergens].sort()]);
      facts.set(baseName(name), (facts.get(baseName(name)) ?? new Set()).add(fact));
    }
    expect([...facts].filter(([, different]) => different.size > 1)).toEqual([]);
  });
});
