// Request body for updating a profile. Every field is optional: only the given ones change.
import { z } from "zod";
import { allergenListSchema, budgetSchema, citySchema, dietSchema } from "./fields";

const addressSchema = z.strictObject({
  line: z.string().trim().min(1).max(200),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

// strictObject rejects unknown keys with a 400. So a body such as { "user_id": "..." } is refused
// instead of silently ignored: the user always comes from the token, never from the body.
export const updateProfileSchema = z.strictObject({
  name: z.string().trim().min(1).max(80).optional(),
  city: citySchema.optional(),
  diet: dietSchema.optional(),
  allergens: allergenListSchema.optional(),
  default_budget: budgetSchema.optional(),
  address: addressSchema.optional(),
});

export type UpdateProfileInput = z.output<typeof updateProfileSchema>;
