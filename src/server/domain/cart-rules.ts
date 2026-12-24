// Per-dish rules for the cart, the preview and placing an order. Pure functions: no database.
// The diet, allergen and open rules live in diet.ts and hours.ts; this file only combines them.
import type { ErrorCode } from "@/server/errors";
import { checkDish } from "./diet";
import type { Allergen, City, Diet, VegType } from "./constants";
import { MAX_QUANTITY_PER_DISH } from "./constants";
import { acceptsOrders } from "./hours";

export type Refusal = { code: ErrorCode; message: string };

// The city and open rules for a restaurant. The menu and the cart use this same rule, so
// "can this user order here?" has one answer everywhere. City is checked first, then open.
export function restaurantRefusal(
  restaurant: { id: string; name: string; city: City; isOpen: boolean },
  user: { city: City },
): Refusal | null {
  if (restaurant.city !== user.city) {
    return {
      code: "RESTAURANT_IN_OTHER_CITY",
      message: `${restaurant.name} (${restaurant.id}) is in ${restaurant.city}, but your delivery city is ${user.city}.`,
    };
  }
  if (!acceptsOrders(restaurant)) {
    return {
      code: "RESTAURANT_CLOSED",
      message: `${restaurant.name} (${restaurant.id}) is not taking orders right now.`,
    };
  }
  return null;
}

// Returns the first rule the dish breaks, or null when it can be ordered.
export function dishRefusal(
  dish: { id: string; name: string; vegType: VegType; jainFriendly: boolean; allergens: Allergen[] },
  restaurant: { id: string; name: string; city: City; isOpen: boolean },
  user: { city: City; diet: Diet; allergens: Allergen[] },
): Refusal | null {
  // Order of checks: 1) city, 2) open (both in restaurantRefusal), 3) allergen, 4) diet.
  // The first failure wins.
  const restaurantProblem = restaurantRefusal(restaurant, user);
  if (restaurantProblem) return restaurantProblem;
  const check = checkDish(dish, user);
  if (check.allergenConflicts.length > 0) {
    return {
      code: "DISH_CONTAINS_ALLERGEN",
      message: `${dish.name} (${dish.id}) cannot be ordered: ${check.reasons.join(", ")}. It conflicts with your allergens.`,
    };
  }
  if (check.breaksDiet) {
    return {
      code: "DISH_BREAKS_DIET",
      message: `${dish.name} (${dish.id}) cannot be ordered: ${check.reasons.join(", ")}.`,
    };
  }
  return null;
}

// Works out the new quantity of a dish. "add" adds to the current quantity, "set" replaces it
// (0 means remove). The caller turns ok: false into an INVALID_QUANTITY refusal.
export function nextQuantity(
  mode: "add" | "set",
  current: number,
  requested: number,
): { ok: true; quantity: number } | { ok: false; message: string } {
  if (!Number.isInteger(requested)) {
    return { ok: false, message: "Quantity must be a whole number." };
  }
  if (mode === "add") {
    if (requested < 1) {
      return { ok: false, message: 'Use a quantity of at least 1 to add, or mode "set" with 0 to remove.' };
    }
    if (current + requested > MAX_QUANTITY_PER_DISH) {
      return {
        ok: false,
        message: `You can have at most ${MAX_QUANTITY_PER_DISH} of one dish (you already have ${current}).`,
      };
    }
    return { ok: true, quantity: current + requested };
  }
  if (requested < 0 || requested > MAX_QUANTITY_PER_DISH) {
    return { ok: false, message: `Quantity must be between 0 and ${MAX_QUANTITY_PER_DISH}. 0 removes the dish.` };
  }
  return { ok: true, quantity: requested };
}

// Used by the preview and by placing an order when a dish that is already in the cart now
// breaks a rule. The message names the dish and the reason, and the next step says to remove it.
export function cartLineRefusal(
  dish: { id: string; name: string },
  refusal: Refusal,
): { code: ErrorCode; message: string; nextStep: string } {
  let message = refusal.message;
  // Restaurant refusals name only the restaurant, so add which dish in the cart is affected.
  // Dish refusals (allergen, diet) already name the dish.
  if (refusal.code === "RESTAURANT_CLOSED" || refusal.code === "RESTAURANT_IN_OTHER_CITY") {
    message = `${dish.name} (${dish.id}) in your cart cannot be ordered: ${refusal.message}`;
  }
  // Removing a dish always works, so this next step is always possible.
  const nextStep = `Remove ${dish.name} (${dish.id}) from the cart (mode "set", quantity 0), then preview again.`;
  return { code: refusal.code, message, nextStep };
}
