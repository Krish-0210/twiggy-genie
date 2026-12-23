import { compactKey } from "./compact-key";
import { ALLERGENS, type Allergen } from "./constants";

// The only allergen normaliser. Sign up, profile, eval token, search and menu all use it.
// Keyed by compactKey(input). One word can mean more than one allergen ("nuts").
const ALLERGEN_KEYWORDS: Record<string, Allergen[]> = {
  dairy: ["dairy"],
  gluten: ["gluten"],
  soy: ["soy"],
  peanut: ["peanut"],
  treenut: ["tree_nut"],
  egg: ["egg"],
  shellfish: ["shellfish"],
  peanuts: ["peanut"],
  treenuts: ["tree_nut"],
  nut: ["peanut", "tree_nut"],
  nuts: ["peanut", "tree_nut"],
  milk: ["dairy"],
  wheat: ["gluten"],
  eggs: ["egg"],
  soya: ["soy"],
  prawn: ["shellfish"],
  shrimp: ["shellfish"],
};

export function normalizeAllergens(inputs: string[]): { allergens: Allergen[]; unknown: string[] } {
  const found = new Set<Allergen>();
  const unknown: string[] = [];

  for (const input of inputs) {
    const key = compactKey(input);
    // Object.hasOwn ignores inherited keys such as "constructor".
    const matches = Object.hasOwn(ALLERGEN_KEYWORDS, key) ? ALLERGEN_KEYWORDS[key] : undefined;
    if (matches === undefined) {
      unknown.push(input);
    } else {
      for (const allergen of matches) {
        found.add(allergen);
      }
    }
  }

  // Keep a stable order (the order of ALLERGENS) so results are easy to compare.
  const allergens = ALLERGENS.filter((allergen) => found.has(allergen));
  return { allergens, unknown };
}

// Unknown allergens are always rejected: silently dropping an allergy would be unsafe.
export function unknownAllergenMessage(unknown: string[]): string {
  const label = unknown.length === 1 ? "allergen" : "allergens";
  const values = unknown.map((value) => `"${value}"`).join(", ");
  return (
    `Unknown ${label} ${values}. Accepted: ${ALLERGENS.join(", ")} ` +
    `(also: nut, nuts, peanuts, tree nuts, milk, wheat, eggs, soya, prawn, shrimp)`
  );
}
