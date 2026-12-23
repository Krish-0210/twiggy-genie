// Profile service: read and update the logged-in user's profile. No Next.js imports.
// The userId always comes from the caller, which takes it from the verified token.
// It is never read from the request body, query or URL.
import { eq } from "drizzle-orm";
import { getDb } from "@/server/db";
import { users, type User } from "@/server/db/schema";
import { defaultAddressFor } from "@/server/domain/cities";
import { notFound } from "@/server/errors";
import type { UpdateProfileInput } from "@/server/schemas/profile";

// The only shape a user is ever returned in. It never includes the password hash.
export function toProfileJson(user: User) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    diet: user.diet,
    allergens: user.allergens,
    city: user.city,
    address: { line: user.addressLine, lat: user.lat, lng: user.lng },
    default_budget: user.defaultBudget,
    is_eval_user: user.isEvalUser,
  };
}

export type ProfileJson = ReturnType<typeof toProfileJson>;

async function findUser(userId: string): Promise<User> {
  const [user] = await getDb().select().from(users).where(eq(users.id, userId));
  if (!user) throw notFound("User");
  return user;
}

export async function getProfile(userId: string): Promise<ProfileJson> {
  return toProfileJson(await findUser(userId));
}

// Updates only the fields that were given, plus updated_at.
export async function updateProfile(userId: string, input: UpdateProfileInput): Promise<ProfileJson> {
  const current = await findUser(userId);
  const changes: Partial<typeof users.$inferInsert> = { updatedAt: new Date() };

  if (input.name !== undefined) changes.name = input.name;
  if (input.diet !== undefined) changes.diet = input.diet;
  if (input.allergens !== undefined) changes.allergens = input.allergens;
  if (input.default_budget !== undefined) changes.defaultBudget = input.default_budget;
  if (input.city !== undefined) changes.city = input.city;

  // A new city without a new address moves the address to the new city's centre,
  // so the address is never left in the old city.
  let address = input.address;
  if (address === undefined && input.city !== undefined && input.city !== current.city) {
    address = defaultAddressFor(input.city);
  }
  if (address !== undefined) {
    changes.addressLine = address.line;
    changes.lat = address.lat;
    changes.lng = address.lng;
  }

  const [updated] = await getDb().update(users).set(changes).where(eq(users.id, userId)).returning();
  if (!updated) throw notFound("User");
  return toProfileJson(updated);
}
