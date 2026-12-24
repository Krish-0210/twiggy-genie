import { describe, expect, test } from "vitest";
import { RELAXABLE_FILTERS, relaxSuggestion } from "@/server/domain/relax";

const FUNNEL_ORDER = [
  "city",
  "cuisine",
  "min_rating",
  "max_price_band",
  "is_open",
  "q",
  "diet",
  "allergen",
  "max_price",
  "spice",
  "max_eta",
];

describe("relaxSuggestion", () => {
  test("a relaxable step suggests itself", () => {
    for (const step of RELAXABLE_FILTERS) {
      expect(relaxSuggestion(step, ["city", step]).relax_filter).toBe(step);
    }
  });

  test("allergen falls back to the last relaxable filter before it", () => {
    const set = ["city", "cuisine", "is_open", "diet", "allergen"];
    expect(relaxSuggestion("allergen", set).relax_filter).toBe("cuisine");
  });

  test("diet falls back to q", () => {
    expect(relaxSuggestion("diet", ["city", "q", "diet"]).relax_filter).toBe("q");
  });

  test("nothing relaxable gives null and a general hint", () => {
    expect(relaxSuggestion("diet", ["city", "diet"]).relax_filter).toBeNull();
    const closed = relaxSuggestion("is_open", ["city", "is_open"]);
    expect(closed.relax_filter).toBeNull();
    expect(closed.suggestion).toBe("Try different search words, another cuisine, or another restaurant.");
  });

  test("never suggests city, is_open, diet or allergen, and never mentions diet or allergen", () => {
    for (const step of FUNNEL_ORDER) {
      for (const set of [FUNNEL_ORDER, ["city", step], [step], []]) {
        const result = relaxSuggestion(step, set);
        expect(["diet", "allergen", "city", "is_open"]).not.toContain(result.relax_filter);
        const text = result.suggestion.toLowerCase();
        expect(text).not.toContain("diet");
        expect(text).not.toContain("allergen");
      }
    }
  });
});
