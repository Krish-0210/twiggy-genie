import { count, eq, getTableName, is, sql } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { getDb } from "@/server/db";
import { seedDatabase } from "@/server/db/seed";
import * as schema from "@/server/db/schema";
import { EMPTY_GATE } from "@/server/genie/gate";
import { addToCartSchema } from "@/server/schemas/cart";
import { placeOrderSchema } from "@/server/schemas/orders";
import { addToCart } from "@/server/services/cart";
import { createChatStore } from "@/server/services/chat";
import { placeOrder, previewOrder } from "@/server/services/checkout";
import { makeUser } from "./helpers";

const { dishes, restaurants } = schema;

async function countRows() {
  const db = getDb();
  const [r] = await db.select({ n: count() }).from(restaurants);
  const [d] = await db.select({ n: count() }).from(dishes);
  return { restaurants: r.n, dishes: d.n };
}

// Every table except the dataset's own two, taken from the schema: a table that is added later is
// checked too.
const USER_TABLES = Object.values<unknown>(schema)
  .filter((value): value is PgTable => is(value, PgTable))
  .map((table) => getTableName(table))
  .filter((name) => name !== "restaurants" && name !== "dishes");

// All rows as Postgres writes them. xmin changes with every update, also one that writes the
// same values, so an equal snapshot means that the rows were not touched at all.
async function snapshotUserTables() {
  const snapshot: Record<string, unknown[]> = {};
  for (const name of USER_TABLES) {
    const result = await getDb().execute(
      sql`select t.xmin::text as version, t::text as row from ${sql.identifier(name)} t order by t::text`,
    );
    snapshot[name] = result.rows;
  }
  return snapshot;
}

describe("seed", () => {
  it("loads 120 restaurants and 3000 dishes", async () => {
    expect(await countRows()).toEqual({ restaurants: 120, dishes: 3000 });
  });

  it("is idempotent: seeding again keeps the same counts", async () => {
    await seedDatabase(getDb());
    expect(await countRows()).toEqual({ restaurants: 120, dishes: 3000 });
  });

  it("stores the dataset values for R001 and D0001", async () => {
    const db = getDb();
    const [restaurant] = await db.select().from(restaurants).where(eq(restaurants.id, "R001"));
    const [dish] = await db.select().from(dishes).where(eq(dishes.id, "D0001"));
    expect(restaurant.name).toBe("Chaat Hub 1");
    expect(dish.name).toBe("Mysore Masala Dosa");
  });

  it("includes dishes with spice level 0", async () => {
    const [row] = await getDb().select({ n: count() }).from(dishes).where(eq(dishes.spiceLevel, 0));
    expect(row.n).toBe(430);
  });

  it("never touches users, carts, orders or chats, and repairs a changed dish", async () => {
    const db = getDb();
    const { user } = await makeUser();
    const add = (quantity: number) => addToCart(user.id, addToCartSchema.parse({ dish_id: "D0005", quantity }));
    // A placed order, then a new active cart with an open preview.
    await add(1);
    const now = new Date("2026-12-24T10:00:00.000Z"); // R001 is open
    const { confirmation_id } = await previewOrder(user.id, now);
    await placeOrder(user.id, placeOrderSchema.parse({ confirmation_id }), now);
    await add(2);
    await previewOrder(user.id, now);
    const chat = await createChatStore().beginTurn({ userId: user.id, messageId: "seed-test", userText: "Hello" });
    expect(chat.gate).toEqual(EMPTY_GATE);

    const before = await snapshotUserTables();
    expect(USER_TABLES).toHaveLength(9);
    for (const name of USER_TABLES) expect(before[name].length, name).toBeGreaterThan(0);

    const [dish] = await db.select().from(dishes).where(eq(dishes.id, "D0005"));
    await db.update(dishes).set({ name: "Changed by hand", price: 1 }).where(eq(dishes.id, "D0005"));

    await seedDatabase(db);
    await seedDatabase(db);

    expect(await snapshotUserTables()).toEqual(before);
    expect(await db.select().from(dishes).where(eq(dishes.id, "D0005"))).toEqual([dish]);
    expect(await countRows()).toEqual({ restaurants: 120, dishes: 3000 });
  });
});
