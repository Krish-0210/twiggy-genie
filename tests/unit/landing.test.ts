import { describe, expect, it } from "vitest";
import { EXAMPLE } from "@/client/landing/example";
import { layoutFor, poseAt } from "@/client/landing/poses";
import { MOVES } from "@/client/landing/scenes";
import { CITY_CENTRES } from "@/server/domain/cities";
import { cartEtaMinutes, haversineKm } from "@/server/domain/eta";
import dishes from "../../data/dishes.json";
import restaurants from "../../data/restaurants.json";

describe("the example order on the landing page", () => {
  const dish = dishes.find(({ id }) => id === EXAMPLE.dish.id)!;
  const restaurant = restaurants.find(({ id }) => id === dish.restaurant_id)!;

  it("is a real dish with its real price", () => {
    expect(EXAMPLE.dish).toEqual({
      id: dish.id,
      name: dish.name,
      vegType: dish.veg_type,
      spiceLevel: dish.spice_level,
      rating: dish.rating,
      price: dish.price,
    });
    expect(EXAMPLE.restaurant).toBe(restaurant.name);
    expect(restaurant.is_open).toBe(true);
  });

  it("says the truth about allergens, budget and time", () => {
    expect(dish.allergens).toEqual(["tree_nut"]);
    expect(EXAMPLE.total).toBeLessThan(EXAMPLE.budget);
    expect(EXAMPLE.deliverTo).toBe(`${restaurant.city} city centre`);
    expect(EXAMPLE.etaMinutes).toBe(cartEtaMinutes([dish.prep_minutes], haversineKm(restaurant, CITY_CENTRES.Hyderabad)));
  });
});

describe("the poses of the pot", () => {
  it("rests between two moves", () => {
    const start = poseAt("wide", MOVES[0].to);
    const end = poseAt("wide", MOVES[1].from);
    expect({ ...end, turn: 0 }).toEqual({ ...start, turn: 0 });
  });

  it("moves without jumps and stays on the stage", () => {
    for (const layout of ["wide", "narrow"] as const) {
      for (let step = 1; step <= 1000; step++) {
        const before = poseAt(layout, (step - 1) / 1000);
        const now = poseAt(layout, step / 1000);
        expect(Math.abs(now.x - before.x)).toBeLessThan(0.01);
        expect(now.y - now.height / 2).toBeGreaterThan(0);
        expect(now.y + now.height / 2).toBeLessThan(1);
      }
    }
  });

  it("lifts the lid in Check only", () => {
    expect([0, 0.29, 0.55, 1].map((progress) => poseAt("narrow", progress).lid)).toEqual([0, 0, 1, 0]);
  });

  it("uses the narrow layout for phones and tall tablets", () => {
    expect(layoutFor(375, 667)).toBe("narrow");
    expect(layoutFor(1024, 1366)).toBe("narrow");
    expect(layoutFor(1440, 700)).toBe("wide");
  });
});
