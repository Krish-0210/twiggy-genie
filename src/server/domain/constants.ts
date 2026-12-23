export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

export const VEG_TYPES = ["veg", "egg", "nonveg"] as const;
export type VegType = (typeof VEG_TYPES)[number];

export const ALLERGENS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"] as const;
export type Allergen = (typeof ALLERGENS)[number];

export const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"] as const;
export type City = (typeof CITIES)[number];

export const ORDER_STATUSES = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

// Money is whole rupees.
export const DEFAULT_BUDGET = 500;
export const MAX_BUDGET = 100000;

// Orders with a total above this (strictly greater) need an extra confirmation. Rs 2,000 exactly does not.
export const HIGH_VALUE_THRESHOLD = 2000;

// A cart line must be 1 to 20; anything else is refused as unreasonable.
export const MAX_QUANTITY_PER_DISH = 20;

// A confirmation id from preview works for 10 minutes, once.
export const CONFIRMATION_TTL_MINUTES = 10;
