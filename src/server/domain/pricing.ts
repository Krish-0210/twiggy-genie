import { HIGH_VALUE_THRESHOLD } from "./constants";

// One cart line as returned in JSON and stored in the preview's items.
export type CartLineSnapshot = {
  dish_id: string;
  name: string;
  unit_price: number;
  quantity: number;
  line_total: number;
};

export function lineTotal(unitPrice: number, quantity: number): number {
  return unitPrice * quantity;
}

// No delivery fee, tax or other charge. The total is exactly the sum of the lines.
export function cartTotal(lines: { line_total: number }[]): number {
  let total = 0;
  for (const line of lines) {
    total += line.line_total;
  }
  return total;
}

// Strictly above the threshold. Rs 2,000 exactly is not high value.
export function isHighValue(total: number): boolean {
  return total > HIGH_VALUE_THRESHOLD;
}

export function isOverBudget(total: number, budget: number): boolean {
  return total > budget;
}

// For messages only.
export function formatRupees(amount: number): string {
  return `Rs ${amount.toLocaleString("en-IN")}`;
}
