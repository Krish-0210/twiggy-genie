// Inputs for placing, reading and listing orders. snake_case, so the MCP tools can reuse them later.
import { z } from "zod";

// strictObject, so a delivery_address or any other key is rejected with a 400.
// The delivery address only ever comes from the user's profile.
export const placeOrderSchema = z.strictObject({
  confirmation_id: z.string().min(1).max(100),
  // Only counts on a second call: the first call above Rs 2,000 always asks the user.
  confirm_high_value: z.boolean().default(false),
});

export type PlaceOrderInput = z.output<typeof placeOrderSchema>;

// Order ids are uuids. A malformed id is a 400 here instead of an invalid-uuid error in Postgres.
export const orderIdSchema = z.uuid();

export const listOrdersSchema = z.strictObject({
  limit: z.number().int().min(1).max(50).default(20),
});

export type ListOrdersInput = z.output<typeof listOrdersSchema>;

// Without order_id, tracking returns the user's latest order.
export const trackOrderSchema = z.strictObject({
  order_id: z.uuid().optional(),
});

export type TrackOrderInput = z.output<typeof trackOrderSchema>;
