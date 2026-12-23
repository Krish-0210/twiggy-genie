// Creates a fresh eval user and a token for it. The user has no email and no password,
// so nobody can log in as it through the normal form. Never log the token.
import { createUser, issueToken } from "@/server/services/auth";
import type { EvalTokenInput } from "@/server/schemas/eval";

export async function createEvalUser(input: EvalTokenInput): Promise<{ token: string }> {
  const user = await createUser({
    email: null,
    passwordHash: null,
    name: "Eval user",
    isEvalUser: true,
    diet: input.diet,
    allergens: input.allergens,
    city: input.city,
    defaultBudget: input.budget,
  });
  const token = await issueToken(user.id);
  return { token };
}
