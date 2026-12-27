// "Your usual" on the empty chat screen: the dish this user orders most, chosen by code (no model).
// It is only a suggestion for the message box. The rules of an order are checked again as always.
import { and, count, desc, eq, isNull, max } from "drizzle-orm";
import { getDb } from "@/server/db";
import { dishes, orderItems, orders, restaurants, type User } from "@/server/db/schema";
import { checkDish } from "@/server/domain/diet";
import { describeError } from "@/server/genie/errors";

// All that the browser gets. times is the number of orders with this dish, not the quantity.
export type UsualDish = { dish: string; restaurant: string; times: number };

type UsualUser = Pick<User, "id" | "city" | "diet" | "allergens">;

// Never throws: without an answer the chat opens as if there were no past order.
export async function getUsualDish(user: UsualUser): Promise<UsualDish | null> {
  try {
    return await findUsualDish(user);
  } catch (error) {
    console.error(`The usual dish could not be loaded: ${describeError(error)}`);
    return null;
  }
}

async function findUsualDish(user: UsualUser): Promise<UsualDish | null> {
  const times = count(orders.id);
  // One row for each dish. Name, city, diet and allergens are today's, not those of the old order.
  const rows = await getDb()
    .select({
      dish: dishes.name,
      restaurant: restaurants.name,
      times,
      vegType: dishes.vegType,
      jainFriendly: dishes.jainFriendly,
      allergens: dishes.allergens,
    })
    .from(orders)
    .innerJoin(orderItems, eq(orderItems.orderId, orders.id))
    .innerJoin(dishes, eq(dishes.id, orderItems.dishId))
    .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
    .where(
      and(
        eq(orders.userId, user.id),
        isNull(orders.cancelledAt),
        eq(restaurants.isOpen, true),
        eq(restaurants.city, user.city),
      ),
    )
    .groupBy(dishes.id, restaurants.id)
    // Most orders first, then the newest. The id only makes the order fixed for dishes of one order.
    .orderBy(desc(times), desc(max(orders.placedAt)), dishes.id);

  const usual = rows.find((row) => checkDish(row, user).ok);
  return usual ? { dish: usual.dish, restaurant: usual.restaurant, times: usual.times } : null;
}
