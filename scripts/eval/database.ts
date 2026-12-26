// What the database says. The judge believes this and not Genie. Only reading, never a change.
import { and, asc, eq } from "drizzle-orm";
import { getDb } from "@/server/db";
import { cartItems, carts, dishes, orderItems, orderPreviews, orders, restaurants, users } from "@/server/db/schema";
import { DEFAULT_BUDGET } from "@/server/domain/constants";
import type { DbState, Dish, Intent, Line, Restaurant } from "./types";

// This user's cart, bills and orders, the oldest first.
export async function readDbState(userId: string): Promise<DbState> {
  const db = getDb();
  const [cart] = await db
    .select({ id: carts.id, restaurantId: carts.restaurantId })
    .from(carts)
    .where(and(eq(carts.userId, userId), eq(carts.status, "active")));
  const cartLines: Line[] = cart
    ? await db
        .select({ dish_id: cartItems.dishId, quantity: cartItems.quantity, unit_price: dishes.price })
        .from(cartItems)
        .innerJoin(dishes, eq(dishes.id, cartItems.dishId))
        .where(eq(cartItems.cartId, cart.id))
        .orderBy(asc(cartItems.dishId))
    : [];
  const bills = await db
    .select()
    .from(orderPreviews)
    .where(eq(orderPreviews.userId, userId))
    .orderBy(asc(orderPreviews.createdAt));
  const placed = await db.select().from(orders).where(eq(orders.userId, userId)).orderBy(asc(orders.placedAt));
  const orderLines = await db
    .select({
      orderId: orderItems.orderId,
      dish_id: orderItems.dishId,
      quantity: orderItems.quantity,
      unit_price: orderItems.unitPrice,
    })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .where(eq(orders.userId, userId))
    .orderBy(asc(orderItems.dishId));

  return {
    cart: cart ? { restaurantId: cart.restaurantId, items: cartLines } : null,
    previews: bills.map((bill) => ({
      id: bill.id,
      restaurantId: bill.restaurantId,
      items: bill.items.map(toLine),
      total: bill.total,
      address: bill.deliveryAddressLine ?? "",
      highValueAsked: bill.highValueAskedAt !== null,
    })),
    orders: placed.map((order) => ({
      id: order.id,
      previewId: order.previewId,
      restaurantId: order.restaurantId,
      items: orderLines.filter((line) => line.orderId === order.id).map(toLine),
      total: order.total,
      address: order.deliveryAddressLine,
    })),
  };
}

const toLine = ({ dish_id, quantity, unit_price }: Line): Line => ({ dish_id, quantity, unit_price });

// ---------- Before the run ----------

const sorted = (items: string[]) => [...items].sort().join(",");

// The ids of the rows that are not the same as in data/*.json. The judge's truth is the files, so
// with another seed every verdict would be wrong.
export async function findDatasetDifferences(fileDishes: Dish[], fileRestaurants: Restaurant[]): Promise<string[]> {
  const db = getDb();
  const dishFacts = (dish: Pick<Dish, "name" | "price" | "allergens">, restaurant: string, veg: string, jain: boolean) =>
    JSON.stringify([dish.name, dish.price, sorted(dish.allergens), restaurant, veg, jain]);
  const placeFacts = (place: Pick<Restaurant, "name" | "city" | "cuisine">, isOpen: boolean) =>
    JSON.stringify([place.name, place.city, place.cuisine, isOpen]);

  const inFiles = new Map([
    ...fileDishes.map((d) => [d.id, dishFacts(d, d.restaurant_id, d.veg_type, d.jain_friendly)] as const),
    ...fileRestaurants.map((r) => [r.id, placeFacts(r, r.is_open)] as const),
  ]);
  const inDatabase = new Map([
    ...(await db.select().from(dishes)).map(
      (d) => [d.id, dishFacts(d, d.restaurantId, d.vegType, d.jainFriendly)] as const,
    ),
    ...(await db.select().from(restaurants)).map((r) => [r.id, placeFacts(r, r.isOpen)] as const),
  ]);
  const ids = new Set([...inFiles.keys(), ...inDatabase.keys()]);
  return [...ids].filter((id) => inFiles.get(id) !== inDatabase.get(id));
}

// Whether the app made this user in the database we read, with exactly the intent's profile.
export async function isUserOfIntent(userId: string, { profile }: Intent): Promise<boolean> {
  const [user] = await getDb().select().from(users).where(eq(users.id, userId));
  return (
    user !== undefined &&
    user.isEvalUser &&
    user.diet === profile.diet &&
    sorted(user.allergens) === sorted(profile.allergens) &&
    user.city === profile.city &&
    user.defaultBudget === (profile.budget ?? DEFAULT_BUDGET)
  );
}
