import { Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { EXAMPLE } from "@/client/landing/example";
import { applyOpening, layoutFor, poseAt, type Pose } from "@/client/landing/poses";
import { opening, OPENING_AT_REST } from "@/client/landing/progress";
import { BAND_Y, GAP_SIDE, LID_RADIUS, LID_Y, lidAt, POT_HEIGHT } from "@/client/landing/scene/shapes";
import { MOVES, restAt } from "@/client/landing/scenes";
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

  it("changes every number without jumps", () => {
    for (const layout of ["wide", "narrow"] as const) {
      const low = { ...poseAt(layout, 0) };
      const high = { ...low };
      const steps = Array.from({ length: 2001 }, (_, step) => poseAt(layout, step / 2000));
      const keys = Object.keys(low) as (keyof Pose)[];
      for (const pose of steps) {
        for (const key of keys) {
          low[key] = Math.min(low[key], pose[key]);
          high[key] = Math.max(high[key], pose[key]);
        }
      }
      for (let step = 1; step < steps.length; step++) {
        for (const key of keys) {
          expect(Math.abs(steps[step][key] - steps[step - 1][key])).toBeLessThanOrEqual(0.02 * (high[key] - low[key]));
        }
      }
    }
  });

  it("travels nearer to the pot between two scenes", () => {
    const { from, to } = MOVES[2];
    const halfway = poseAt("wide", (from + to) / 2).distance;
    expect(halfway).toBeLessThan(Math.min(poseAt("wide", from).distance, poseAt("wide", to).distance));
  });

  it("lifts the lid in Check only", () => {
    expect([0, 1, 2, 3].map((scene) => poseAt("narrow", restAt(scene)).lid)).toEqual([0, 0, 1, 0]);
  });

  // The free part of the screen in every scene, from the sizes in stage.module.css.
  it.each([
    ["wide", 1440, 900], ["wide", 1440, 700], ["wide", 1024, 768], ["wide", 1920, 1080],
    ["narrow", 375, 667], ["narrow", 375, 812], ["narrow", 768, 1024],
  ] as const)("keeps the pot out of the text while a scene rests: %s %i x %i", (layout, width, height) => {
    const header = (width < 768 ? 56 : 64) / height;
    const free = {
      wide: [[0.27, 0.73], [0.48, Infinity], [-Infinity, 0.5], [0.48, Infinity]],
      narrow: [Math.min(0.63, 1 - 225 / height), 0.48, 0.44, height <= 700 ? 0.41 : 0.43],
    };
    for (let scene = 0; scene < 4; scene++) {
      const box = seenBox(poseAt(layout, restAt(scene), width / height), width / height);
      expect(box.top).toBeGreaterThan(header);
      if (layout === "wide") {
        const [left, right] = free.wide[scene];
        expect(box.left).toBeGreaterThan(left);
        expect(box.right).toBeLessThan(right);
      } else {
        expect(box.bottom).toBeLessThan(free.narrow[scene] - 0.01);
        const shadow = seenBox(poseAt(layout, restAt(scene), width / height), width / height, true);
        expect(shadow.bottom).toBeLessThan(free.narrow[scene]);
      }
    }
  });

  it("shows the whole pot with its shadow at the end, where the stage scrolls away", () => {
    for (const [width, height] of [[1440, 900], [1440, 700], [1024, 768], [1920, 1080], [375, 667], [768, 1024]]) {
      const layout = layoutFor(width, height);
      expect(seenBox(poseAt(layout, 1, width / height), width / height, true).bottom).toBeLessThan(1);
    }
  });

  it("shows exactly the hero when the opening rests", () => {
    expect(opening).toEqual(OPENING_AT_REST);
    expect(applyOpening(poseAt("wide", 0))).toEqual(poseAt("wide", 0));
  });

  it("uses the narrow layout for phones and tall tablets", () => {
    expect(layoutFor(375, 667)).toBe("narrow");
    expect(layoutFor(1024, 1366)).toBe("narrow");
    expect(layoutFor(1440, 700)).toBe("wide");
  });
});

/** The box around the pot on the screen, in fractions of it: what the camera of the scene sees. */
function seenBox(pose: Pose, aspect: number, withShadow = false) {
  const points: Vector3[] = [];
  const ring = (radius: number, y: number, change = (point: Vector3) => point) => {
    for (let i = 0; i < 48; i++) {
      const angle = (i / 48) * 2 * Math.PI;
      points.push(change(new Vector3(Math.sin(angle) * radius, y, Math.cos(angle) * radius)));
    }
  };
  const lid = lidAt(pose.lid);
  const onLid = (point: Vector3) =>
    point.add(new Vector3(0, 0, LID_RADIUS)).applyAxisAngle(X, -lid.angle).add(new Vector3(0, lid.y, lid.z)).applyAxisAngle(Y, GAP_SIDE);
  ring(withShadow ? 0.87 : 0.5, 0);
  ring(1, 0.62); // the belly
  ring(0.9, 1.37); // the brass lip
  ring(LID_RADIUS, 0, onLid);
  ring(0.11, POT_HEIGHT - LID_Y, onLid); // the knob
  for (const side of [-42, 138]) {
    const angle = (side * Math.PI) / 180 + pose.turn + pose.orbit; // the rings of the two handles
    for (const [out, y] of [[1, BAND_Y], [1.12, BAND_Y - 0.46], [1.05, BAND_Y - 0.2]]) {
      for (const across of [-0.2, 0.2]) points.push(new Vector3(across, y, out).applyAxisAngle(Y, angle));
    }
  }

  const seen = points.map((point) => {
    point.y -= POT_HEIGHT / 2;
    point.applyAxisAngle(new Vector3(0, 0, 1), pose.tilt).applyAxisAngle(X, pose.pitch);
    const size = ((pose.height / POT_HEIGHT) * pose.distance) / (pose.distance - point.z);
    return { x: pose.x + (point.x * size) / aspect, y: pose.y - point.y * size };
  });
  const xs = seen.map(({ x }) => x);
  const ys = seen.map(({ y }) => y);
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
}
const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);
