// Request body for adding, changing or removing a dish in the cart.
import { z } from "zod";

// The schema checks shape only. The cart service decides whether the quantity is reasonable,
// so a caller that skips this schema (a future MCP tool) still meets every rule.
// strictObject rejects unknown keys, such as a price, with a 400.
export const addToCartSchema = z.strictObject({
  dish_id: z.string().regex(/^D\d+$/, "Dish id must look like D0001"),
  quantity: z.number().int().default(1),
  // "add" increases the quantity, "set" sets it exactly (0 removes the dish).
  mode: z.enum(["add", "set"]).default("add"),
  // Only used when the dish is from another restaurant: true empties the cart first.
  replace_cart: z.boolean().default(false),
});

export type AddToCartInput = z.output<typeof addToCartSchema>;
