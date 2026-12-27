// "Your usual": which past dish the empty chat offers. Against the real test database, with orders
// made through previewOrder and placeOrder.
import { and, eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getDb } from "@/server/db";
import { dishes, restaurants } from "@/server/db/schema";
import { addToCartSchema } from "@/server/schemas/cart";
import { placeOrderSchema } from "@/server/schemas/orders";
import { addToCart } from "@/server/services/cart";
import { placeOrder, previewOrder } from "@/server/services/checkout";
import { cancelOrder } from "@/server/services/orders";
import { updateProfile } from "@/server/services/profile";
import { getUsualDish } from "@/server/services/usual";
import { makeUser } from "./helpers";

// All three are in Bengaluru. No allergens, vegetarian:
const DOSA = { id: "D0001", dish: "Mysore Masala Dosa", restaurant: "Chaat Hub 1" };
// Vegetarian, with dairy and tree nuts:
const RASMALAI = { id: "D0151", dish: "Rasmalai", restaurant: "Dosa Junction 7", restaurantId: "R007" };
// Not vegetarian:
const CHICKEN = { id: "D0002", dish: "Chettinad Chicken", restaurant: "Chaat Hub 1" };

const offer = ({ dish, restaurant }: { dish: string; restaurant: string }, times: number) => ({ dish, restaurant, times });

// Places one order on this day of December 2026 and returns its id.
async function order(userId: string, dishId: string, day: number, quantity = 1): Promise<string> {
  const at = orderTime(day);
  await addToCart(userId, addToCartSchema.parse({ dish_id: dishId, quantity }));
  const preview = await previewOrder(userId, at);
  const placed = await placeOrder(userId, placeOrderSchema.parse({ confirmation_id: preview.confirmation_id }), at);
  return placed.order_id;
}

function orderTime(day: number): Date {
  return new Date(Date.UTC(2026, 11, day, 12));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("choosing the usual dish", () => {
  it("is null without orders", async () => {
    const { user } = await makeUser();
    expect(await getUsualDish(user)).toBeNull();
  });

  it("is the dish in the most orders, whatever the quantity and the date, with only its label data", async () => {
    const { user } = await makeUser();
    await order(user.id, RASMALAI.id, 1);
    await order(user.id, RASMALAI.id, 2);
    await order(user.id, DOSA.id, 3, 4);
    expect(await getUsualDish(user)).toEqual(offer(RASMALAI, 2));
  });

  it("is the newest on a tie", async () => {
    const { user } = await makeUser();
    await order(user.id, RASMALAI.id, 1);
    await order(user.id, DOSA.id, 2);
    expect(await getUsualDish(user)).toEqual(offer(DOSA, 1));
    await order(user.id, DOSA.id, 3);
    await order(user.id, RASMALAI.id, 4);
    expect(await getUsualDish(user)).toEqual(offer(RASMALAI, 2));
  });

  it("ignores cancelled orders", async () => {
    const { user } = await makeUser();
    await order(user.id, DOSA.id, 1);
    for (const day of [2, 3]) {
      await cancelOrder(user.id, await order(user.id, RASMALAI.id, day), orderTime(day));
    }
    expect(await getUsualDish(user)).toEqual(offer(DOSA, 1));
  });

  it("never uses another user's orders", async () => {
    const { user } = await makeUser();
    const { user: other } = await makeUser();
    await order(other.id, RASMALAI.id, 1);
    await order(other.id, RASMALAI.id, 2);
    expect(await getUsualDish(user)).toBeNull();
    await order(user.id, DOSA.id, 1);
    expect(await getUsualDish(user)).toEqual(offer(DOSA, 1));
  });
});

describe("a dish that cannot be ordered now is skipped, and the next one is used", () => {
  it("closed restaurant", async () => {
    const { user } = await makeUser();
    await order(user.id, RASMALAI.id, 1);
    await order(user.id, RASMALAI.id, 2);
    await order(user.id, DOSA.id, 3);
    const setOpen = (isOpen: boolean) =>
      getDb().update(restaurants).set({ isOpen }).where(eq(restaurants.id, RASMALAI.restaurantId));
    try {
      await setOpen(false);
      expect(await getUsualDish(user)).toEqual(offer(DOSA, 1));
    } finally {
      await setOpen(true);
    }
    expect(await getUsualDish(user)).toEqual(offer(RASMALAI, 2));
  });

  it("restaurant in another city than the saved one", async () => {
    const { user } = await makeUser();
    await order(user.id, RASMALAI.id, 1);
    await order(user.id, RASMALAI.id, 2);
    const moved = await updateProfile(user.id, { city: "Pune" });
    expect(await getUsualDish(moved)).toBeNull();

    const [pune] = await getDb()
      .select({ id: dishes.id, dish: dishes.name, restaurant: restaurants.name })
      .from(dishes)
      .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
      .where(and(eq(restaurants.city, "Pune"), eq(restaurants.isOpen, true)))
      .orderBy(dishes.id)
      .limit(1);
    await order(user.id, pune.id, 3);
    expect(await getUsualDish(moved)).toEqual(offer(pune, 1));
  });

  it("an allergen that was added after the order", async () => {
    const { user } = await makeUser();
    await order(user.id, RASMALAI.id, 1);
    await order(user.id, RASMALAI.id, 2);
    await order(user.id, DOSA.id, 3);
    expect(await getUsualDish(user)).toEqual(offer(RASMALAI, 2));
    expect(await getUsualDish(await updateProfile(user.id, { allergens: ["dairy"] }))).toEqual(offer(DOSA, 1));
  });

  it("a stricter diet, and null when no dish is left", async () => {
    const { user } = await makeUser();
    await order(user.id, CHICKEN.id, 1);
    await order(user.id, CHICKEN.id, 2);
    await order(user.id, DOSA.id, 3);
    expect(await getUsualDish(user)).toEqual(offer(CHICKEN, 2));
    expect(await getUsualDish(await updateProfile(user.id, { diet: "veg" }))).toEqual(offer(DOSA, 1));
    // The dosa is not Jain friendly.
    expect(await getUsualDish(await updateProfile(user.id, { diet: "jain" }))).toBeNull();
  });
});

it("a failed lookup is logged without its data and gives null", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const { user } = await makeUser();
  expect(await getUsualDish({ ...user, id: "not-a-uuid" })).toBeNull();
  expect(log).toHaveBeenCalledTimes(1);
  expect(log.mock.calls[0]).toEqual([expect.stringMatching(/^The usual dish could not be loaded: \w+$/)]);
});
