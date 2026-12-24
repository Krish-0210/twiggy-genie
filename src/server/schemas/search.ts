// Inputs for restaurant search and the menu. snake_case, so the MCP tools can reuse them later.
// strictObject rejects unknown keys with a 400 that names the key, so a typo such as
// "max_prise" is reported instead of silently ignored.
import { z } from "zod";
import { allergenListSchema, citySchema, dietSchema } from "./fields";

const spiceSchema = z.number().int().min(0).max(5);

export const searchInputSchema = z
  .strictObject({
    city: citySchema.optional(),
    cuisine: z.string().trim().min(1).max(50).optional(),
    // Free text, split into words. Matched against dish name, restaurant name and cuisine.
    q: z.string().trim().min(1).max(100).optional(),
    veg: z.boolean().optional(),
    diet: dietSchema.optional(),
    exclude_allergens: allergenListSchema.optional(),
    // Whole rupees.
    max_price: z.number().int().min(0).optional(),
    max_price_band: z.number().int().min(1).max(4).optional(),
    min_rating: z.number().min(0).max(5).optional(),
    max_eta: z.number().int().positive().optional(),
    min_spice: spiceSchema.optional(),
    max_spice: spiceSchema.optional(),
    // When true, return only restaurants that take orders.
    is_open: z.boolean().optional(),
    limit: z.number().int().min(1).max(50).default(10),
    // How many restaurants to skip. Use next_offset from the previous result.
    offset: z.number().int().min(0).max(1000).default(0),
  })
  .refine(
    (input) =>
      input.min_spice === undefined || input.max_spice === undefined || input.min_spice <= input.max_spice,
    { message: "min_spice must not be greater than max_spice", path: ["min_spice"] },
  );

// The default limit returns the whole menu (each restaurant has 25 dishes), so REST callers
// that send no limit get the same data as before.
export const MENU_MAX_LIMIT = 50;

export const menuInputSchema = z.strictObject({
  restaurant_id: z.string().regex(/^R\d+$/, "Restaurant id must look like R001"),
  diet: dietSchema.optional(),
  exclude_allergens: allergenListSchema.optional(),
  limit: z.number().int().min(1).max(MENU_MAX_LIMIT).default(MENU_MAX_LIMIT),
  offset: z.number().int().min(0).max(1000).default(0),
});

export type SearchInput = z.output<typeof searchInputSchema>;
export type MenuInput = z.output<typeof menuInputSchema>;
