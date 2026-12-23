// Creates a fresh eval user and a token for it. The user has no email and no password,
// so nobody can log in as it through the normal form. Never log the token.
import { getDb } from "@/server/db";
import type { EvalTokenInput } from "@/server/schemas/eval";
import { createUser, issueToken } from "@/server/services/auth";

export async function createEvalUser(input: EvalTokenInput): Promise<{ token: string }> {
  // One transaction: if the token cannot be stored, the user insert is rolled back too,
  // so a failure never leaves behind a user that has no token.
  return getDb().transaction(async (tx) => {
    const user = await createUser(
      {
        email: null,
        passwordHash: null,
        name: "Eval user",
        isEvalUser: true,
        diet: input.diet,
        allergens: input.allergens,
        city: input.city,
        defaultBudget: input.budget,
      },
      tx,
    );
    const token = await issueToken(user.id, tx);
    return { token };
  });
}
