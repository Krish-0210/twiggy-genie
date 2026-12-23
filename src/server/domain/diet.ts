// Diet and allergen rules. Pure functions, reused by search, menu and (later) the cart.
//
// Diet rules:
// - nonveg: every dish is allowed.
// - eggetarian: vegType is "veg" or "egg".
// - veg: vegType is "veg".
// - jain: vegType is "veg" AND jainFriendly is true. Both conditions are required.
//
// Allergen rules:
// - A dish is blocked if its effective allergens overlap the user's allergens.
// - Effective allergens = the dish's allergens, plus "egg" when vegType is "egg".
// - Diet and allergen checks are independent, and both must pass.
import { compactKey } from "./compact-key";
import type { Allergen, Diet, VegType } from "./constants";

// Keyed by compactKey(input), so "non-veg", "Non Veg" and "NON_VEG" all become "nonveg".
// There is deliberately no "vegan" key: veg dishes here can contain dairy, so mapping
// vegan to veg would serve dairy to a vegan user.
const DIET_KEYWORDS: Record<string, Diet> = {
  veg: "veg",
  jain: "jain",
  eggetarian: "eggetarian",
  nonveg: "nonveg",
  vegetarian: "veg",
  nonvegetarian: "nonveg",
  eggitarian: "eggetarian",
};

export function normalizeDiet(input: string): Diet | null {
  const key = compactKey(input);
  // Object.hasOwn ignores inherited keys such as "constructor".
  return Object.hasOwn(DIET_KEYWORDS, key) ? DIET_KEYWORDS[key] : null;
}

export function dietErrorMessage(input: string): string {
  if (compactKey(input) === "vegan") {
    return (
      `Diet "${input}" is not supported: vegetarian dishes here can contain dairy, ` +
      `so vegan meals cannot be guaranteed. The closest option is diet "veg" with ` +
      `allergens ["dairy"]. Accepted diets: veg, jain, eggetarian, nonveg.`
    );
  }
  return (
    `Unknown diet "${input}". Accepted: veg, jain, eggetarian, nonveg ` +
    `(also: vegetarian, non-veg, non vegetarian, eggitarian)`
  );
}

// Loosest to strictest. Each diet allows a subset of the one before it.
export const DIET_STRICTNESS: Diet[] = ["nonveg", "eggetarian", "veg", "jain"];

export function stricterDiet(a: Diet, b: Diet): Diet {
  return DIET_STRICTNESS.indexOf(a) >= DIET_STRICTNESS.indexOf(b) ? a : b;
}

// The dish fields the rules need. Real dish objects can have more fields.
export type DishRuleFields = {
  vegType: VegType;
  jainFriendly: boolean;
  allergens: Allergen[];
};

export type DietProfile = {
  diet: Diet;
  allergens: Allergen[];
};

export function dishFitsDiet(dish: { vegType: VegType; jainFriendly: boolean }, diet: Diet): boolean {
  switch (diet) {
    case "nonveg":
      return true;
    case "eggetarian":
      return dish.vegType === "veg" || dish.vegType === "egg";
    case "veg":
      return dish.vegType === "veg";
    case "jain":
      return dish.vegType === "veg" && dish.jainFriendly === true;
  }
}

// An egg dish always counts as containing egg, even if its allergen list forgets it.
export function effectiveAllergens(dish: { vegType: VegType; allergens: Allergen[] }): Allergen[] {
  const result = [...dish.allergens];
  if (dish.vegType === "egg" && !result.includes("egg")) {
    result.push("egg");
  }
  return result;
}

export function allergenConflicts(
  dish: { vegType: VegType; allergens: Allergen[] },
  userAllergens: Allergen[],
): Allergen[] {
  return effectiveAllergens(dish).filter((allergen) => userAllergens.includes(allergen));
}

export type DishCheck = {
  ok: boolean;
  breaksDiet: boolean;
  allergenConflicts: Allergen[];
  reasons: string[];
};

export function checkDish(dish: DishRuleFields, profile: DietProfile): DishCheck {
  const breaksDiet = !dishFitsDiet(dish, profile.diet);
  const conflicts = allergenConflicts(dish, profile.allergens);

  const reasons: string[] = [];
  if (breaksDiet) {
    reasons.push(`not suitable for ${profile.diet} diet`);
  }
  for (const allergen of conflicts) {
    reasons.push(`contains ${allergen}`);
  }

  return {
    ok: !breaksDiet && conflicts.length === 0,
    breaksDiet,
    allergenConflicts: conflicts,
    reasons,
  };
}

export type HiddenCounts = { total: number; diet: number; allergen: number };

// Counting rule: total counts each hidden dish once. A dish that breaks both the diet
// and an allergen adds 1 to diet AND 1 to allergen, so diet + allergen can exceed total.
export function filterDishesForProfile<T extends DishRuleFields>(
  dishes: T[],
  profile: DietProfile,
): { visible: T[]; hidden: HiddenCounts } {
  const visible: T[] = [];
  const hidden: HiddenCounts = { total: 0, diet: 0, allergen: 0 };

  for (const dish of dishes) {
    const check = checkDish(dish, profile);
    if (check.ok) {
      visible.push(dish);
      continue;
    }
    hidden.total += 1;
    if (check.breaksDiet) {
      hidden.diet += 1;
    }
    if (check.allergenConflicts.length > 0) {
      hidden.allergen += 1;
    }
  }

  return { visible, hidden };
}
