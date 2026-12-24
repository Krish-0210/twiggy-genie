// Cart service: add, change, remove and view the cart. No Next.js imports.
// Every cart rule is enforced here, so routes, the MCP server and the agent cannot skip one.
// Restaurant descriptions are never read: only the columns below are loaded.
import { and, asc, eq, sql } from "drizzle-orm";
import { getDb, type DbOrTransaction, type DbTransaction } from "@/server/db";
import {
  cartItems,
  carts,
  dishes,
  restaurants,
  users,
  type Cart,
  type CartItem,
  type Dish,
  type User,
} from "@/server/db/schema";
import { dishRefusal, nextQuantity } from "@/server/domain/cart-rules";
import type { City } from "@/server/domain/constants";
import { cartEtaMinutes, haversineKm } from "@/server/domain/eta";
import { cartTotal, isOverBudget, lineTotal, overBudgetMessage, type CartLineSnapshot } from "@/server/domain/pricing";
import { notFound, refuse } from "@/server/errors";
import type { AddToCartInput } from "@/server/schemas/cart";

// The restaurant fields the cart and checkout need.
const restaurantColumns = {
  id: restaurants.id,
  name: restaurants.name,
  city: restaurants.city,
  isOpen: restaurants.isOpen,
  lat: restaurants.lat,
  lng: restaurants.lng,
};

export type CartRestaurant = { id: string; name: string; city: City; isOpen: boolean; lat: number; lng: number };

export type CartLine = { item: CartItem; dish: Dish };

export async function findUser(db: DbOrTransaction, userId: string): Promise<User> {
  const [user] = await db.select().from(users).where(eq(users.id, userId));
  if (!user) throw notFound("User");
  return user;
}

export async function loadRestaurant(db: DbOrTransaction, restaurantId: string): Promise<CartRestaurant> {
  const [restaurant] = await db.select(restaurantColumns).from(restaurants).where(eq(restaurants.id, restaurantId));
  if (!restaurant) throw notFound("Restaurant");
  return restaurant;
}

// Locks the user's active cart row until the transaction ends. Null when there is none.
export async function lockActiveCart(tx: DbTransaction, userId: string): Promise<Cart | null> {
  const [cart] = await tx
    .select()
    .from(carts)
    .where(and(eq(carts.userId, userId), eq(carts.status, "active")))
    .for("update");
  return cart ?? null;
}

// If two requests create the first cart at the same time, the one-active-cart index lets only
// one insert win. The other insert does nothing, and both then lock and use that one cart.
async function getOrCreateActiveCart(tx: DbTransaction, userId: string, restaurantId: string): Promise<Cart> {
  const existing = await lockActiveCart(tx, userId);
  if (existing) return existing;
  await tx.insert(carts).values({ userId, restaurantId }).onConflictDoNothing();
  const created = await lockActiveCart(tx, userId);
  if (!created) throw new Error("Could not create the active cart");
  return created;
}

// The cart's lines with their dishes, in dish id order.
export async function loadCartLines(db: DbOrTransaction, cartId: string): Promise<CartLine[]> {
  return db
    .select({ item: cartItems, dish: dishes })
    .from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
    .where(eq(cartItems.cartId, cartId))
    .orderBy(asc(cartItems.dishId));
}

export function toCartLine(dish: Dish, quantity: number): CartLineSnapshot {
  return {
    dish_id: dish.id,
    name: dish.name,
    unit_price: dish.price,
    quantity,
    line_total: lineTotal(dish.price, quantity),
  };
}

// Every change bumps the version, so an earlier preview can no longer be used.
// All cart changes call this, so the version rule lives in one function.
export async function bumpCartVersion(tx: DbTransaction, cartId: string): Promise<void> {
  await tx
    .update(carts)
    .set({ version: sql`${carts.version} + 1`, updatedAt: new Date() })
    .where(eq(carts.id, cartId));
}

// The cart as returned in JSON. A cart with no lines belongs to no restaurant.
export function buildCartView(user: User, restaurant: CartRestaurant | null, lines: CartLine[]) {
  if (restaurant === null || lines.length === 0) {
    return {
      restaurant: null,
      items: [],
      item_count: 0,
      total: 0,
      eta_minutes: null,
      default_budget: user.defaultBudget,
      over_budget: false,
      budget_message: null as string | null,
    };
  }
  const items = lines.map((line) => toCartLine(line.dish, line.item.quantity));
  const total = cartTotal(items);
  let itemCount = 0;
  for (const item of items) {
    itemCount += item.quantity;
  }
  const distanceKm = haversineKm({ lat: user.lat, lng: user.lng }, { lat: restaurant.lat, lng: restaurant.lng });
  return {
    restaurant: { id: restaurant.id, name: restaurant.name, city: restaurant.city, is_open: restaurant.isOpen },
    items,
    item_count: itemCount,
    total,
    eta_minutes: cartEtaMinutes(
      lines.map((line) => line.dish.prepMinutes),
      distanceKm,
    ),
    default_budget: user.defaultBudget,
    over_budget: isOverBudget(total, user.defaultBudget),
    budget_message: overBudgetMessage(total, user.defaultBudget),
  };
}

export type CartView = ReturnType<typeof buildCartView>;

export async function viewCart(userId: string): Promise<CartView> {
  const db = getDb();
  const user = await findUser(db, userId);
  const [cart] = await db
    .select()
    .from(carts)
    .where(and(eq(carts.userId, userId), eq(carts.status, "active")));
  if (!cart) return buildCartView(user, null, []);
  const lines = await loadCartLines(db, cart.id);
  if (lines.length === 0) return buildCartView(user, null, []);
  const restaurant = await loadRestaurant(db, cart.restaurantId);
  return buildCartView(user, restaurant, lines);
}

// Adds, changes or removes one dish. Returns the cart after the change.
export async function addToCart(userId: string, input: AddToCartInput): Promise<CartView> {
  // 1. Load the user (fresh profile), the dish and its restaurant.
  const db = getDb();
  const user = await findUser(db, userId);
  const [dish] = await db.select().from(dishes).where(eq(dishes.id, input.dish_id));
  if (!dish) throw refuse("DISH_NOT_FOUND", `No dish with id ${input.dish_id}.`);
  const restaurant = await loadRestaurant(db, dish.restaurantId);

  // 2. Everything below runs in one transaction. A refusal throws, and the whole transaction
  //    rolls back, so a refused call never changes the cart.
  await db.transaction(async (tx) => {
    // a. Lock the cart first, so two calls at the same moment cannot both read the old quantity.
    //    A cart created here by a call that then changes nothing stays empty, which is the
    //    same as having no cart.
    const cart = await getOrCreateActiveCart(tx, userId, dish.restaurantId);

    // b. Read the lines. An empty cart belongs to no restaurant, whatever its restaurant_id says.
    const lines = await loadCartLines(tx, cart.id);
    const cartIsEmpty = lines.length === 0;
    const fromOtherRestaurant = !cartIsEmpty && cart.restaurantId !== dish.restaurantId;

    // c. Current quantity of this dish. 0 when it is not in the cart, and also 0 when the cart
    //    is from another restaurant, because those lines would be cleared.
    let current = 0;
    if (!fromOtherRestaurant) {
      const line = lines.find((l) => l.item.dishId === dish.id);
      if (line) current = line.item.quantity;
    }

    // d. New quantity (1 to 20, or 0 with "set" to remove).
    const next = nextQuantity(input.mode, current, input.quantity);
    if (!next.ok) {
      throw refuse("INVALID_QUANTITY", `${dish.name} (${dish.id}): ${next.message}`);
    }

    // e. No change: for example "set 0" for a dish that is not in the cart. Nothing is written.
    if (next.quantity === current) return;

    // f. Lowering or removing. The dish rules are not checked: lowering and removing must
    //    always work, even if the restaurant closed or the profile changed since the dish was
    //    added. Otherwise the user could be stuck with a cart they cannot fix.
    if (next.quantity < current) {
      if (next.quantity === 0) {
        await tx.delete(cartItems).where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dish.id)));
      } else {
        await tx
          .update(cartItems)
          .set({ quantity: next.quantity })
          .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dish.id)));
      }
      await bumpCartVersion(tx, cart.id);
      return;
    }

    // g. Increase or new dish: check city, open, allergen and diet before anything is written.
    const refusal = dishRefusal(dish, restaurant, user);
    if (refusal) throw refuse(refusal.code, refusal.message);

    // h. Dish from another restaurant. This comes after every check (steps d and g), so a
    //    refused dish never empties the cart.
    if (fromOtherRestaurant) {
      if (!input.replace_cart) {
        const old = await loadRestaurant(tx, cart.restaurantId);
        throw refuse(
          "DIFFERENT_RESTAURANT",
          `Your cart has dishes from ${old.name} (${old.id}), and this dish is from ${restaurant.name} ` +
            `(${restaurant.id}). A cart can hold dishes from one restaurant only.`,
          `Ask the user whether to empty the cart from ${old.name}. If yes, send the same request with replace_cart: true.`,
        );
      }
      await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
    }

    // i. Point the cart at this restaurant (after clearing it, or because it was empty).
    if (cart.restaurantId !== dish.restaurantId) {
      await tx.update(carts).set({ restaurantId: dish.restaurantId }).where(eq(carts.id, cart.id));
    }

    // j. Write the line: insert it, or update the quantity if the dish is already there.
    await tx
      .insert(cartItems)
      .values({ cartId: cart.id, dishId: dish.id, quantity: next.quantity })
      .onConflictDoUpdate({ target: [cartItems.cartId, cartItems.dishId], set: { quantity: next.quantity } });

    // k. Bump the version.
    await bumpCartVersion(tx, cart.id);
  });

  // 3. After the commit, return the cart.
  return viewCart(userId);
}
