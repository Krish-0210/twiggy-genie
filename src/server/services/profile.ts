// Profile service. The rest of it (get and update) comes with the profile routes.
import type { User } from "@/server/db/schema";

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
