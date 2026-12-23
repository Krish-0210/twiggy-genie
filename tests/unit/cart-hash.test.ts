import { describe, expect, test } from "vitest";
import { cartHash } from "@/server/lib/cart-hash";

const lines = [
  { dishId: "D0001", quantity: 2, unitPrice: 343 },
  { dishId: "D0005", quantity: 1, unitPrice: 286 },
];

describe("cartHash", () => {
  test("is 64 hex characters", () => {
    expect(cartHash("R001", lines)).toMatch(/^[0-9a-f]{64}$/);
  });

  test("line order does not matter", () => {
    expect(cartHash("R001", [...lines].reverse())).toBe(cartHash("R001", lines));
  });

  test("a changed quantity, price, dish or restaurant changes it", () => {
    const base = cartHash("R001", lines);
    expect(cartHash("R001", [{ ...lines[0], quantity: 3 }, lines[1]])).not.toBe(base);
    expect(cartHash("R001", [{ ...lines[0], unitPrice: 344 }, lines[1]])).not.toBe(base);
    expect(cartHash("R001", [{ ...lines[0], dishId: "D0002" }, lines[1]])).not.toBe(base);
    expect(cartHash("R002", lines)).not.toBe(base);
  });
});
