// Shared Zod field schemas for diet, city, allergens and budget.
// Every endpoint must use these. Do not write a second normaliser.
import { z } from "zod";
import { normalizeAllergens, unknownAllergenMessage } from "@/server/domain/allergens";
import { cityErrorMessage, normalizeCity } from "@/server/domain/cities";
import { MAX_BUDGET } from "@/server/domain/constants";
import { dietErrorMessage, normalizeDiet } from "@/server/domain/diet";

export const dietSchema = z.string().transform((value, ctx) => {
  const diet = normalizeDiet(value);
  if (diet === null) {
    ctx.addIssue({ code: "custom", message: dietErrorMessage(value) });
    return z.NEVER;
  }
  return diet;
});

export const citySchema = z.string().transform((value, ctx) => {
  const city = normalizeCity(value);
  if (city === null) {
    ctx.addIssue({ code: "custom", message: cityErrorMessage(value) });
    return z.NEVER;
  }
  return city;
});

export const allergenListSchema = z.array(z.string()).transform((values, ctx) => {
  const { allergens, unknown } = normalizeAllergens(values);
  if (unknown.length > 0) {
    ctx.addIssue({ code: "custom", message: unknownAllergenMessage(unknown) });
    return z.NEVER;
  }
  return allergens;
});

// Whole rupees.
export const budgetSchema = z.number().int().min(1).max(MAX_BUDGET);
