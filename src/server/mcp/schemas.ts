// Input and output schemas of the 8 MCP tools.
//
// Inputs are plain strict objects with enums and short texts, so the JSON Schema an assistant
// sees is clear. Each handler then passes the arguments through the existing REST schema, so
// every validation and normalisation rule stays in one place. Strict inputs refuse unknown
// arguments such as user_id or delivery_address.
//
// Outputs list only structured facts. No restaurant free text is ever part of a tool result.
import { z } from "zod";
import {
  ALLERGENS,
  DIETS,
  HIGH_VALUE_THRESHOLD,
  MAX_QUANTITY_PER_DISH,
  ORDER_STATUSES,
  VEG_TYPES,
} from "@/server/domain/constants";
import { formatRupees } from "@/server/domain/pricing";

// ---------- Inputs ----------

const ORDER_ID_TEXT = "An order_id from a place_order or track_order result.";

const dietInput = z.enum(DIETS);
const allergenListInput = z.array(z.enum(ALLERGENS));
const offsetInput = z
  .number()
  .int()
  .min(0)
  .max(1000)
  .default(0)
  .describe("Use next_offset from the previous result to get more.");

export const searchToolInputSchema = z.strictObject({
  q: z
    .string()
    .min(1)
    .max(100)
    .optional()
    .describe("Words to match in dish names, restaurant names or cuisine, for example 'paneer biryani'."),
  cuisine: z.string().min(1).max(50).optional().describe("Exact cuisine, for example 'Chinese'."),
  city: z
    .string()
    .optional()
    .describe("Leave this out. The user's profile city is always used, and any other city is refused."),
  diet: dietInput
    .optional()
    .describe("Only makes the search stricter than the user's saved diet. It can never loosen it."),
  exclude_allergens: allergenListInput
    .optional()
    .describe("Extra allergens to avoid. They are added to the user's saved allergens, which always apply."),
  max_price: z.number().int().min(0).optional().describe("Highest dish price, in whole rupees."),
  max_price_band: z.number().int().min(1).max(4).optional().describe("Highest restaurant price band, 1 to 4."),
  min_rating: z.number().min(0).max(5).optional().describe("Lowest restaurant rating, 0 to 5."),
  max_eta: z.number().int().min(1).optional().describe("Longest delivery time, in minutes."),
  min_spice: z.number().int().min(0).max(5).optional().describe("Lowest dish spice level, 0 to 5."),
  max_spice: z.number().int().min(0).max(5).optional().describe("Highest dish spice level, 0 to 5."),
  open_only: z
    .boolean()
    .default(true)
    .describe("Default true: only restaurants that can take orders now."),
  limit: z.number().int().min(1).max(10).default(5).describe("How many restaurants to return, 1 to 10."),
  offset: offsetInput,
});

export const menuToolInputSchema = z.strictObject({
  restaurant_id: z
    .string()
    .regex(/^R\d+$/, "Restaurant id must look like R001")
    .describe("A restaurant id from search_restaurants results, for example R001."),
  diet: dietInput
    .optional()
    .describe("Only makes the menu stricter than the user's saved diet. It can never loosen it."),
  exclude_allergens: allergenListInput
    .optional()
    .describe("Extra allergens to avoid. They are added to the user's saved allergens, which always apply."),
  limit: z.number().int().min(1).max(25).default(10).describe("How many dishes to return, 1 to 25."),
  offset: offsetInput,
});

export const addToCartToolInputSchema = z.strictObject({
  dish_id: z
    .string()
    .regex(/^D\d+$/, "Dish id must look like D0001")
    .describe("A dish id from search_restaurants or get_menu results, for example D0001."),
  // The range is enforced by the cart service, so a bad quantity is refused with
  // INVALID_QUANTITY and a next step.
  quantity: z
    .number()
    .int()
    .default(1)
    .describe(
      `With mode add: how many to add (at least 1). With mode set: the exact quantity, 0 to ${MAX_QUANTITY_PER_DISH}; 0 removes the dish.`,
    ),
  mode: z
    .enum(["add", "set"])
    .default("add")
    .describe("add (the default) increases the quantity; set sets it exactly."),
  replace_cart: z
    .boolean()
    .default(false)
    .describe("Only after the user agreed to empty a cart from another restaurant."),
});

export const noArgumentsInputSchema = z.strictObject({});

export const placeOrderToolInputSchema = z.strictObject({
  confirmation_id: z
    .string()
    .min(1)
    .max(100)
    .describe("The confirmation_id from the latest preview_order result."),
  confirm_high_value: z
    .boolean()
    .default(false)
    .describe(
      `Set to true only after place_order was refused with EXTRA_CONFIRMATION_REQUIRED and the user agreed again to this order above ${formatRupees(HIGH_VALUE_THRESHOLD)}. Leave it out otherwise.`,
    ),
});

export const trackOrderToolInputSchema = z.strictObject({
  order_id: z.uuid().optional().describe(`${ORDER_ID_TEXT} Leave it out for the user's latest order.`),
});

export const cancelOrderToolInputSchema = z.strictObject({
  order_id: z.uuid().describe(ORDER_ID_TEXT),
});

// ---------- Outputs ----------

const dishOutput = z.object({
  id: z.string(),
  name: z.string(),
  price: z.number().int(),
  veg_type: z.enum(VEG_TYPES),
  jain_friendly: z.boolean(),
  spice_level: z.number().int(),
  allergens: z.array(z.enum(ALLERGENS)),
  rating: z.number(),
  prep_minutes: z.number().int(),
  eta_minutes: z.number().int(),
});

// A dish to offer when nothing matched. not_met names the filters it misses.
const alternativeOutput = dishOutput.extend({
  restaurant: z.object({ id: z.string(), name: z.string(), city: z.string(), cuisine: z.string() }),
  not_met: z.array(z.string()),
});

const lineOutput = z.object({
  dish_id: z.string(),
  name: z.string(),
  unit_price: z.number().int(),
  quantity: z.number().int(),
  line_total: z.number().int(),
});

const addressOutput = z.object({ line: z.string(), lat: z.number(), lng: z.number() });

const restaurantRefOutput = z.object({ id: z.string(), name: z.string() });

export const searchOutputSchema = z.object({
  applied_filters: z.object({
    city: z.string(),
    diet: z.enum(DIETS),
    allergens: z.array(z.enum(ALLERGENS)),
    cuisine: z.string().optional(),
    q: z.string().optional(),
    max_price: z.number().int().optional(),
    max_price_band: z.number().int().optional(),
    min_rating: z.number().optional(),
    max_eta: z.number().int().optional(),
    min_spice: z.number().int().optional(),
    max_spice: z.number().int().optional(),
    open_only: z.boolean(),
  }),
  total_matches: z.number().int(),
  offset: z.number().int(),
  limit: z.number().int(),
  next_offset: z.number().int().nullable(),
  restaurants: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      city: z.string(),
      cuisine: z.string(),
      rating: z.number(),
      price_band: z.number().int(),
      is_open: z.boolean(),
      distance_km: z.number(),
      eta_minutes: z.number().int(),
      matching_dish_count: z.number().int(),
      top_dishes: z.array(dishOutput),
    }),
  ),
  empty_reason: z
    .object({
      filter: z.string(),
      message: z.string(),
      relax_filter: z.string().nullable(),
      suggestion: z.string(),
      alternatives: z.array(alternativeOutput),
      alternatives_note: z.string().nullable(),
    })
    .nullable(),
});

export const menuOutputSchema = z.object({
  restaurant: z.object({
    id: z.string(),
    name: z.string(),
    city: z.string(),
    cuisine: z.string(),
    rating: z.number(),
    price_band: z.number().int(),
    is_open: z.boolean(),
    distance_km: z.number(),
  }),
  ordering: z.object({
    can_order: z.boolean(),
    code: z.string().nullable(),
    reason: z.string().nullable(),
  }),
  filtered_for: z.object({ diet: z.enum(DIETS), allergens: z.array(z.enum(ALLERGENS)) }),
  hidden: z.object({ total: z.number().int(), diet: z.number().int(), allergen: z.number().int() }),
  total_dishes: z.number().int(),
  offset: z.number().int(),
  limit: z.number().int(),
  next_offset: z.number().int().nullable(),
  dishes: z.array(dishOutput),
  empty_reason: z.string().nullable(),
});

export const cartOutputSchema = z.object({
  restaurant: z.object({ id: z.string(), name: z.string(), city: z.string(), is_open: z.boolean() }).nullable(),
  items: z.array(lineOutput),
  item_count: z.number().int(),
  total: z.number().int(),
  eta_minutes: z.number().int().nullable(),
  default_budget: z.number().int(),
  over_budget: z.boolean(),
  budget_message: z.string().nullable(),
});

export const previewOutputSchema = z.object({
  confirmation_id: z.string(),
  expires_at: z.string(),
  expires_in_seconds: z.number().int(),
  restaurant: restaurantRefOutput,
  items: z.array(lineOutput),
  total: z.number().int(),
  delivery_address: addressOutput,
  eta_minutes: z.number().int(),
  warnings: z.array(z.object({ code: z.enum(["OVER_BUDGET", "HIGH_VALUE"]), message: z.string() })),
  requires_extra_confirmation: z.boolean(),
  default_budget: z.number().int(),
  over_budget: z.boolean(),
  budget_message: z.string().nullable(),
});

export const orderOutputSchema = z.object({
  order_id: z.string(),
  status: z.enum(ORDER_STATUSES),
  can_cancel: z.boolean(),
  restaurant: restaurantRefOutput,
  items: z.array(lineOutput),
  total: z.number().int(),
  delivery_address: addressOutput,
  eta_minutes: z.number().int(),
  placed_at: z.string(),
  delivered_by: z.string(),
  cancelled_at: z.string().nullable(),
  timeline: z.array(z.object({ status: z.enum(ORDER_STATUSES), at: z.string() })),
  demo_speed: z.number().int(),
  demo_note: z.string().nullable(),
});

export type DishOutput = z.output<typeof dishOutput>;
export type AlternativeOutput = z.output<typeof alternativeOutput>;
export type LineOutput = z.output<typeof lineOutput>;
export type SearchOutput = z.output<typeof searchOutputSchema>;
export type MenuOutput = z.output<typeof menuOutputSchema>;
export type CartOutput = z.output<typeof cartOutputSchema>;
export type PreviewOutput = z.output<typeof previewOutputSchema>;
export type OrderOutput = z.output<typeof orderOutputSchema>;
