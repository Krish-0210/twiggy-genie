import { describe, expect, it } from "vitest";
import { layoutFor, poseAt } from "@/client/landing/poses";
import { restAt, sceneAt } from "@/client/landing/scenes";
import {
  ITEMS,
  itemsFor,
  newSpot,
  SPARK_COUNTS,
  sparkAt,
  spiceAt,
  TEXT,
  type Cursor,
  type Place,
  type Spot,
} from "@/client/landing/scene/spice-paths";

const SIZES = [
  [375, 812],
  [768, 1024],
  [1024, 768],
  [1440, 700],
  [1440, 900],
];
const POT_HEIGHT = 1.945;
const MOUTH = { x: 0, y: 0.3, z: 0.1 };
const NO_CURSOR: Cursor = { x: 0, y: 0, strength: 0 };

// The screen at the rest of a scene, as the pot sees it.
function placeAt(width: number, height: number, scene: number): Place {
  const layout = layoutFor(width, height);
  const pose = poseAt(layout, restAt(scene));
  const halfHeight = POT_HEIGHT / pose.height / 2;
  return { layout, pose, view: { halfWidth: (halfHeight * width) / height, halfHeight }, mouth: MOUTH };
}

const at = (spice: (typeof ITEMS)[number], scene: number, place: Place, time = 0, cursor = NO_CURSOR, gather = 1): Spot =>
  spiceAt(spice, scene, gather, time, place, cursor, newSpot());

/** Where a spot is on the screen, as fractions from the left and from the top. */
const onScreen = ({ x, y }: Spot, { pose, view }: Place) => [
  pose.x + x / (2 * view.halfWidth),
  pose.y - y / (2 * view.halfHeight),
];

function textUnder(spot: Spot, place: Place, scene: number) {
  const [x, y] = onScreen(spot, place);
  return TEXT[place.layout][scene].find((t) => x > t.left && x < t.right && y > t.top && y < t.bottom);
}

describe("the spices", () => {
  it("are enough on a desktop, and fewer on a phone", () => {
    expect(ITEMS.length).toBeGreaterThanOrEqual(14);
    expect(ITEMS.length).toBeLessThanOrEqual(20);
    expect(itemsFor(true).length).toBeLessThan(ITEMS.length);
    expect(new Set(itemsFor(true).map((i) => i.kind)).size).toBe(5);
    expect(SPARK_COUNTS.light).toBeLessThan(SPARK_COUNTS.full);
  });

  it("are at the same place for the same moment", () => {
    const place = placeAt(1440, 900, 0);
    expect(at(ITEMS[0], 1.4, place, 3)).toEqual(at(ITEMS[0], 1.4, place, 3));
  });

  it("never jump from one scroll position to the next", () => {
    for (const [width, height] of SIZES) {
      const place = placeAt(width, height, 0);
      for (const spice of ITEMS) {
        let last = at(spice, 0, place);
        for (let step = 1; step <= 600; step++) {
          const next = at(spice, step / 200, place);
          expect(Math.hypot(next.x - last.x, next.y - last.y), `${width}x${height} ${spice.kind} ${spice.home} at ${step / 200}`).toBeLessThan(0.3);
          expect(Math.abs(next.size - last.size)).toBeLessThan(0.12);
          last = next;
        }
      }
    }
  });

  it("never rest on a text, also when the cursor pushes them", () => {
    for (const [width, height] of SIZES) {
      for (const scene of [0, 1, 2]) {
        const place = placeAt(width, height, scene);
        for (const spice of ITEMS) {
          for (const time of [0, 2.5, 7, 11]) {
            const free = at(spice, scene, place, time);
            expect(textUnder(free, place, scene), `${width}x${height} scene ${scene} ${spice.kind}`).toBeUndefined();
            for (const [dx, dy] of [[0.3, 0], [-0.3, 0], [0, 0.3], [0, -0.3]]) {
              const pushed = at(spice, scene, place, time, { x: free.x + dx, y: free.y + dy, strength: 1 });
              expect(textUnder(pushed, place, scene), `pushed ${width}x${height} ${scene} ${spice.kind}`).toBeUndefined();
            }
          }
        }
      }
    }
  });

  it("move away from the cursor, only a little", () => {
    const place = placeAt(1440, 900, 0);
    const free = at(ITEMS[0], 0, place);
    const pushed = at(ITEMS[0], 0, place, 0, { x: free.x - 0.2, y: free.y, strength: 1 });
    expect(pushed.x - free.x).toBeGreaterThan(0.05);
    expect(pushed.x - free.x).toBeLessThan(0.3);
  });

  it("gather from outside the screen to their places in the hero", () => {
    const place = placeAt(1440, 900, 0);
    for (const spice of ITEMS) {
      const start = at(spice, 0, place, 1, NO_CURSOR, 0);
      const [x, y] = onScreen(start, place);
      expect(x < 0 || x > 1 || y < 0 || y > 1).toBe(true);
      expect(at(spice, 0, place, 1, NO_CURSOR, 1)).toEqual(at(spice, 0, place, 1));
      const almost = at(spice, 0, place, 1, NO_CURSOR, 0.9999);
      expect(almost.x).toBeCloseTo(at(spice, 0, place, 1).x, 2);
    }
  });

  it("burst out of the pot and hang around it in Check", () => {
    const place = placeAt(1440, 900, 2);
    for (const spice of ITEMS) {
      const hanging = at(spice, 2, place);
      expect(hanging.size).toBeGreaterThan(0.5);
      const through = at(spice, 1.5, place); // inside, while the pot passes the new text
      expect(through.size).toBe(0);
      expect(Math.hypot(through.x - MOUTH.x, through.y - MOUTH.y)).toBeLessThan(0.15);
    }
  });

  it("are all inside the pot at the end of Confirm", () => {
    const place = placeAt(1440, 900, 3);
    for (const spice of ITEMS) {
      const inside = at(spice, sceneAt(1), place, 5);
      expect(inside.size).toBe(0);
      expect(Math.abs(inside.x - MOUTH.x)).toBeLessThan(0.1);
      expect(inside.y).toBeLessThan(MOUTH.y + 0.1);
    }
    for (let i = 0; i < SPARK_COUNTS.full; i++) expect(sparkAt(i, 3, 1, 5, place, newSpot()).glow).toBe(0);
  });
});
