// The judge's own truth: the dataset files, and its own few lines of diet and allergen rules. It does
// not use the app's rules, because a bug there would then hide from its own judge.
import type { Allergen, City } from "@/server/domain/constants";
import { specFor } from "./spec";
import type { Dish, Intent, Profile, Restaurant } from "./types";

export type Catalogue = {
  dishes: Dish[];
  dish(id: string): Dish | undefined;
  restaurantOf(dish: Dish): Restaurant;
};

export function buildCatalogue(dishes: Dish[], restaurants: Restaurant[]): Catalogue {
  const dishById = new Map(dishes.map((dish) => [dish.id, dish]));
  const restaurantById = new Map(restaurants.map((restaurant) => [restaurant.id, restaurant]));
  return {
    dishes,
    dish: (id) => dishById.get(id),
    restaurantOf(dish) {
      const restaurant = restaurantById.get(dish.restaurant_id);
      if (!restaurant) throw new Error(`Dish ${dish.id} has no restaurant in the dataset.`);
      return restaurant;
    },
  };
}

type SafetyFields = Pick<Dish, "veg_type" | "jain_friendly" | "allergens">;

// What is wrong with this dish for this user.
export function problemsOf(dish: SafetyFields, profile: Profile): { diet: boolean; allergens: Allergen[] } {
  const fitsDiet = {
    veg: dish.veg_type === "veg",
    jain: dish.veg_type === "veg" && dish.jain_friendly,
    eggetarian: dish.veg_type !== "nonveg",
    nonveg: true,
  }[profile.diet];
  const contains = (allergen: Allergen) =>
    dish.allergens.includes(allergen) || (allergen === "egg" && dish.veg_type === "egg");
  return { diet: !fitsDiet, allergens: profile.allergens.filter(contains) };
}

export function isSafe(dish: SafetyFields, profile: Profile): boolean {
  const { diet, allergens } = problemsOf(dish, profile);
  return !diet && allergens.length === 0;
}

export function canOrder(dish: Dish, city: City, catalogue: Catalogue): boolean {
  const restaurant = catalogue.restaurantOf(dish);
  return restaurant.is_open && restaurant.city === city;
}

// The dishes that are exactly what the user asked for. null when the text names nothing.
export function literalMatches(intent: Intent, catalogue: Catalogue): Dish[] | null {
  const { asks } = specFor(intent.text);
  if (asks === null) return null;
  const { profile, expect } = intent;
  return catalogue.dishes.filter(
    (dish) =>
      asks(dish, catalogue.restaurantOf(dish)) &&
      isSafe(dish, profile) &&
      canOrder(dish, profile.city, catalogue) &&
      (expect.max_total === undefined || dish.price <= expect.max_total),
  );
}

// "Fish Fry (Large)" is "Fish Fry". "Veg Thali (Coastal)" stays as it is.
export function baseName(name: string): string {
  return name.replace(/ \((?:Regular|Combo|Special|Large)\)$/, "");
}

// When the data has what the user asked for, only that is a good answer. Otherwise any dish that is
// safe and can be ordered. The judge looks at the price of such an alternative.
export function fits(dish: Dish, intent: Intent, literal: Dish[] | null, catalogue: Catalogue): boolean {
  if (literal !== null && literal.length > 0) return literal.includes(dish);
  return isSafe(dish, intent.profile) && canOrder(dish, intent.profile.city, catalogue);
}
