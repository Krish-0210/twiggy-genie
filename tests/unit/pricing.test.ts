import { describe, expect, test } from "vitest";
import { cartTotal, formatRupees, isHighValue, isOverBudget, lineTotal, overBudgetMessage } from "@/server/domain/pricing";

function line(unit: number, quantity: number) {
  return { line_total: lineTotal(unit, quantity) };
}

describe("pricing", () => {
  test("line total is price times quantity", () => {
    expect(lineTotal(343, 2)).toBe(686);
  });

  test("the Rs 2,000 cart totals exactly 2000 with no fee", () => {
    expect(cartTotal([line(228, 2), line(286, 3), line(343, 2)])).toBe(2000);
  });

  test("the Rs 2,001 cart totals exactly 2001", () => {
    expect(cartTotal([line(228, 1), line(286, 5), line(343, 1)])).toBe(2001);
  });

  test("an empty cart totals 0", () => {
    expect(cartTotal([])).toBe(0);
  });

  test("high value is strictly above Rs 2,000", () => {
    expect(isHighValue(2000)).toBe(false);
    expect(isHighValue(2001)).toBe(true);
  });

  test("over budget is strictly above the budget", () => {
    expect(isOverBudget(500, 500)).toBe(false);
    expect(isOverBudget(501, 500)).toBe(true);
  });

  test("overBudgetMessage is null within budget and exact text above it", () => {
    expect(overBudgetMessage(500, 500)).toBeNull();
    expect(overBudgetMessage(686, 500)).toBe("Total Rs 686 is above your default budget of Rs 500.");
  });

  test("formatRupees groups digits", () => {
    expect(formatRupees(2001)).toBe("Rs 2,001");
  });
});
