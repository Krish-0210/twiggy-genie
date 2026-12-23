import { describe, expect, test } from "vitest";
import { allergenListSchema, budgetSchema, citySchema, dietSchema } from "@/server/schemas/fields";

function firstMessage(result: { success: boolean; error?: { issues: { message: string }[] } }) {
  return result.error?.issues[0]?.message ?? "";
}

describe("dietSchema", () => {
  test("normalises diet names", () => {
    expect(dietSchema.parse(" Veg ")).toBe("veg");
    expect(dietSchema.parse("non-veg")).toBe("nonveg");
  });

  test("rejects vegan with the specific message", () => {
    const result = dietSchema.safeParse("vegan");
    expect(result.success).toBe(false);
    expect(firstMessage(result)).toContain("dairy");
  });

  test("rejects an unknown diet and names it", () => {
    const result = dietSchema.safeParse("keto");
    expect(result.success).toBe(false);
    expect(firstMessage(result)).toContain('"keto"');
  });
});

describe("citySchema", () => {
  test("normalises city names", () => {
    expect(citySchema.parse("bangalore")).toBe("Bengaluru");
    expect(citySchema.parse("New Delhi")).toBe("Delhi");
  });

  test("rejects an unknown city and names it", () => {
    const result = citySchema.safeParse("Gotham");
    expect(result.success).toBe(false);
    expect(firstMessage(result)).toContain('"Gotham"');
  });
});

describe("allergenListSchema", () => {
  test("normalises allergen names", () => {
    expect(allergenListSchema.parse(["Nuts", "milk"])).toEqual(["dairy", "peanut", "tree_nut"]);
  });

  test("rejects unknown allergens and names them", () => {
    const result = allergenListSchema.safeParse(["peanut", "kiwi"]);
    expect(result.success).toBe(false);
    expect(firstMessage(result)).toContain('"kiwi"');
  });
});

describe("budgetSchema", () => {
  test("accepts whole rupees within range", () => {
    expect(budgetSchema.parse(500)).toBe(500);
  });

  test("rejects zero, fractions and values above the maximum", () => {
    expect(budgetSchema.safeParse(0).success).toBe(false);
    expect(budgetSchema.safeParse(99.5).success).toBe(false);
    expect(budgetSchema.safeParse(100001).success).toBe(false);
  });
});
