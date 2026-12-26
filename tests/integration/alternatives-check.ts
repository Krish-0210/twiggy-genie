// Checks alternatives against the dataset files, with its own few lines of rules. It does not use
// domain/diet.ts, because a bug there would then hide here too. Used over the service and over /mcp.
import { readFileSync } from "node:fs";
import { expect } from "vitest";
import type { Allergen, City, Diet } from "@/server/domain/constants";

type Profile = { diet: Diet; allergens: Allergen[]; city: City };
type DishRow = {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  allergens: string[];
  price: number;
};
type RestaurantRow = { id: string; name: string; city: string; cuisine: string; is_open: boolean };

export type OfferedDish = {
  id: string;
  name: string;
  price: number;
  restaurant: { id: string; name: string; city: string; cuisine: string };
  not_met: string[];
};

function read<T>(name: string): T[] {
  return JSON.parse(readFileSync(`data/${name}.json`, "utf8")) as T[];
}

const dishRows = new Map(read<DishRow>("dishes").map((dish) => [dish.id, dish]));
const restaurantRows = new Map(read<RestaurantRow>("restaurants").map((restaurant) => [restaurant.id, restaurant]));

// The profiles of all 40 intents.
export const PROFILES = read<{ id: number; profile: Profile }>("intents");

export const SEARCHES: Record<string, string | number>[] = [
  { q: "dessert", max_price: 150 },
  { cuisine: "Chinese" },
  { q: "prawn curry" },
  { q: "egg fried rice" },
  { q: "zzzz" },
  { max_price: 1 },
  { min_spice: 5, max_eta: 1 },
];

export function expectSafeAlternatives(offered: OfferedDish[], profile: Profile, about: string): void {
  expect(offered.length, about).toBeLessThanOrEqual(3);
  for (const offer of offered) {
    const label = `${about}: ${offer.id}`;
    const dish = dishRows.get(offer.id)!;
    const restaurant = restaurantRows.get(dish.restaurant_id)!;
    expect(offer, label).toMatchObject({ name: dish.name, price: dish.price });
    expect(offer.restaurant, label).toEqual({
      id: restaurant.id,
      name: restaurant.name,
      city: profile.city,
      cuisine: restaurant.cuisine,
    });
    expect(restaurant.city, label).toBe(profile.city);
    expect(restaurant.is_open, label).toBe(true);
    if (profile.diet === "veg" || profile.diet === "jain") expect(dish.veg_type, label).toBe("veg");
    if (profile.diet === "jain") expect(dish.jain_friendly, label).toBe(true);
    if (profile.diet === "eggetarian") expect(dish.veg_type, label).not.toBe("nonveg");
    for (const allergen of profile.allergens) {
      expect(dish.allergens, label).not.toContain(allergen);
      if (allergen === "egg") expect(dish.veg_type, label).not.toBe("egg");
    }
    expect(offer.not_met.length, label).toBeGreaterThan(0);
  }
}
