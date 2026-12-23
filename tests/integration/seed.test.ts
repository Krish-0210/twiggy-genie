import { count, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { getDb } from "@/server/db";
import { seedDatabase } from "@/server/db/seed";
import { dishes, restaurants } from "@/server/db/schema";

async function countRows() {
  const db = getDb();
  const [r] = await db.select({ n: count() }).from(restaurants);
  const [d] = await db.select({ n: count() }).from(dishes);
  return { restaurants: r.n, dishes: d.n };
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
});
