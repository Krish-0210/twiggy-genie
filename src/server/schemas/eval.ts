// Request body for the eval token endpoint. Unknown keys are ignored (the default behaviour).
import { z } from "zod";
import { DEFAULT_BUDGET } from "@/server/domain/constants";
import { allergenListSchema, budgetSchema, citySchema, dietSchema } from "./fields";

export const evalTokenSchema = z.object({
  diet: dietSchema,
  allergens: allergenListSchema.default([]),
  city: citySchema,
  budget: budgetSchema.default(DEFAULT_BUDGET),
});

export type EvalTokenInput = z.output<typeof evalTokenSchema>;
