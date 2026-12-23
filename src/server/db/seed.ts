// Loads the restaurant and dish dataset from data/*.json into the database.
// Safe to run many times: rows are inserted, or updated when the id already exists. Nothing is deleted.
import { readFileSync } from "node:fs";
import path from "node:path";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { ALLERGENS, CITIES, VEG_TYPES } from "@/server/domain/constants";
import type { Db } from "./index";
import { dishes, restaurants } from "./schema";

export const restaurantRowSchema = z.object({
  id: z.string().regex(/^R\d+$/),
  name: z.string().min(1),
  city: z.enum(CITIES),
  cuisine: z.string().min(1),
  description: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number().min(0).max(5),
  open_hours: z.string().regex(/^\d{2}:\d{2}-\d{2}:\d{2}$/),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
});

export const dishRowSchema = z.object({
  id: z.string().regex(/^D\d+$/),
  restaurant_id: z.string().regex(/^R\d+$/),
  name: z.string().min(1),
  veg_type: z.enum(VEG_TYPES),
  jain_friendly: z.boolean(),
  // The dataset contains 0 (not spicy).
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.enum(ALLERGENS)),
  price: z.number().int().min(0),
  prep_minutes: z.number().int().positive(),
  rating: z.number().min(0).max(5),
});

// Reads one JSON file and validates every row. A bad row is reported by its id.
function readRows<T>(file: string, schema: z.ZodType<T>): T[] {
  const rows: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!Array.isArray(rows)) {
    throw new Error(`${file} must contain a JSON array`);
  }
  return rows.map((row, index) => {
    const result = schema.safeParse(row);
    if (!result.success) {
      const id = (row as { id?: unknown })?.id ?? `row ${index}`;
      throw new Error(`Invalid data in ${file} (${String(id)}): ${result.error.message}`);
    }
    return result.data;
  });
}

export function loadDataset(dataDir = path.join(process.cwd(), "data")) {
  return {
    restaurants: readRows(path.join(dataDir, "restaurants.json"), restaurantRowSchema),
    dishes: readRows(path.join(dataDir, "dishes.json"), dishRowSchema),
  };
}

const DISH_CHUNK_SIZE = 1000;

export async function seedDatabase(db: Db, dataDir?: string): Promise<{ restaurants: number; dishes: number }> {
  const data = loadDataset(dataDir);

  // One transaction: either the whole dataset is loaded or nothing changes.
  await db.transaction(async (tx) => {
    // Restaurants first, because dishes reference them.
    await tx
      .insert(restaurants)
      .values(
        data.restaurants.map((r) => ({
          id: r.id,
          name: r.name,
          city: r.city,
          cuisine: r.cuisine,
          description: r.description,
          lat: r.lat,
          lng: r.lng,
          rating: r.rating,
          openHours: r.open_hours,
          isOpen: r.is_open,
          priceBand: r.price_band,
        })),
      )
      .onConflictDoUpdate({
        target: restaurants.id,
        // "excluded" is the row we tried to insert. On a repeat run it overwrites the existing row.
        set: {
          name: sql.raw("excluded.name"),
          city: sql.raw("excluded.city"),
          cuisine: sql.raw("excluded.cuisine"),
          description: sql.raw("excluded.description"),
          lat: sql.raw("excluded.lat"),
          lng: sql.raw("excluded.lng"),
          rating: sql.raw("excluded.rating"),
          openHours: sql.raw("excluded.open_hours"),
          isOpen: sql.raw("excluded.is_open"),
          priceBand: sql.raw("excluded.price_band"),
        },
      });

    // Dishes in chunks of 1000 rows, to stay well inside the Postgres parameter limit.
    for (let start = 0; start < data.dishes.length; start += DISH_CHUNK_SIZE) {
      const chunk = data.dishes.slice(start, start + DISH_CHUNK_SIZE);
      await tx
        .insert(dishes)
        .values(
          chunk.map((d) => ({
            id: d.id,
            restaurantId: d.restaurant_id,
            name: d.name,
            vegType: d.veg_type,
            jainFriendly: d.jain_friendly,
            spiceLevel: d.spice_level,
            allergens: d.allergens,
            price: d.price,
            prepMinutes: d.prep_minutes,
            rating: d.rating,
          })),
        )
        .onConflictDoUpdate({
          target: dishes.id,
          set: {
            restaurantId: sql.raw("excluded.restaurant_id"),
            name: sql.raw("excluded.name"),
            vegType: sql.raw("excluded.veg_type"),
            jainFriendly: sql.raw("excluded.jain_friendly"),
            spiceLevel: sql.raw("excluded.spice_level"),
            allergens: sql.raw("excluded.allergens"),
            price: sql.raw("excluded.price"),
            prepMinutes: sql.raw("excluded.prep_minutes"),
            rating: sql.raw("excluded.rating"),
          },
        });
    }
  });

  return { restaurants: data.restaurants.length, dishes: data.dishes.length };
}
