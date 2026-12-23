import { describe, expect, test } from "vitest";
import { normalizeAllergens, unknownAllergenMessage } from "@/server/domain/allergens";

describe("normalizeAllergens", () => {
  test("ignores case, spaces, hyphens and underscores", () => {
    for (const input of ["Tree Nut", "tree-nut", "TREE_NUT", "treenut"]) {
      expect(normalizeAllergens([input])).toEqual({ allergens: ["tree_nut"], unknown: [] });
    }
  });

  test("maps each alias to its allergen", () => {
    const cases: [string, string][] = [
      ["peanuts", "peanut"],
      ["Tree Nuts", "tree_nut"],
      ["milk", "dairy"],
      ["wheat", "gluten"],
      ["eggs", "egg"],
      ["soya", "soy"],
      ["prawn", "shellfish"],
      ["shrimp", "shellfish"],
    ];
    for (const [input, expected] of cases) {
      expect(normalizeAllergens([input]).allergens).toEqual([expected]);
    }
  });

  test("nut and nuts mean both peanut and tree_nut", () => {
    expect(normalizeAllergens(["nut"]).allergens).toEqual(["peanut", "tree_nut"]);
    expect(normalizeAllergens(["Nuts"]).allergens).toEqual(["peanut", "tree_nut"]);
  });

  test("removes duplicates", () => {
    expect(normalizeAllergens(["peanut", "Peanuts", "nuts"]).allergens).toEqual([
      "peanut",
      "tree_nut",
    ]);
  });

  test("returns results in the standard allergen order", () => {
    expect(normalizeAllergens(["shellfish", "milk", "egg"]).allergens).toEqual([
      "dairy",
      "egg",
      "shellfish",
    ]);
  });

  test("reports unknown values instead of dropping them", () => {
    const result = normalizeAllergens(["dairy", "lactose"]);
    expect(result).toEqual({ allergens: ["dairy"], unknown: ["lactose"] });
    expect(unknownAllergenMessage(result.unknown)).toContain('"lactose"');
  });

  test("an empty list gives an empty result", () => {
    expect(normalizeAllergens([])).toEqual({ allergens: [], unknown: [] });
  });
});

describe("inherited object keys are not allergens", () => {
  test.each(["constructor", "toString", "__proto__", "hasOwnProperty"])("%s is reported as unknown", (input) => {
    expect(normalizeAllergens([input])).toEqual({ allergens: [], unknown: [input] });
  });
});
