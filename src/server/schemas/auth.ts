// Request bodies for sign up and log in.
import { z } from "zod";
import { DEFAULT_BUDGET } from "@/server/domain/constants";
import { allergenListSchema, budgetSchema, citySchema, dietSchema } from "./fields";

// Emails are trimmed and lowercased before the format check, so they are stored in one form
// and "A@X.com " and "a@x.com" are the same account.
const emailSchema = z.string().trim().toLowerCase().pipe(z.email());

export const signUpSchema = z.object({
  email: emailSchema,
  password: z.string().min(8).max(200),
  name: z.string().trim().min(1).max(80),
  city: citySchema,
  diet: dietSchema,
  allergens: allergenListSchema.default([]),
  default_budget: budgetSchema.default(DEFAULT_BUDGET),
});

export const logInSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(200),
});

export type SignUpInput = z.output<typeof signUpSchema>;
export type LogInInput = z.output<typeof logInSchema>;
