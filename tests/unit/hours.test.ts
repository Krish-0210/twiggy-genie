import { describe, expect, test } from "vitest";
import { acceptsOrders, isWithinListedHours, parseOpenHours } from "@/server/domain/hours";

// Times are written in IST so the cases are easy to read.
const at = (time: string) => new Date(`2026-12-23T${time}:00+05:30`);

describe("isWithinListedHours across midnight (18:00-02:00)", () => {
  test("is within the hours", () => {
    for (const time of ["18:00", "23:59", "00:00", "01:59"]) {
      expect(isWithinListedHours("18:00-02:00", at(time))).toBe(true);
    }
  });

  test("is outside the hours", () => {
    for (const time of ["02:00", "12:00", "17:59"]) {
      expect(isWithinListedHours("18:00-02:00", at(time))).toBe(false);
    }
  });
});

describe("isWithinListedHours on the same day (10:00-23:00)", () => {
  test("is within the hours", () => {
    expect(isWithinListedHours("10:00-23:00", at("10:00"))).toBe(true);
    expect(isWithinListedHours("10:00-23:00", at("22:59"))).toBe(true);
  });

  test("is outside the hours", () => {
    for (const time of ["09:59", "23:00", "01:00"]) {
      expect(isWithinListedHours("10:00-23:00", at(time))).toBe(false);
    }
  });
});

test("a UTC timestamp is converted to IST", () => {
  // 20:00 UTC is 01:30 IST the next day.
  expect(isWithinListedHours("18:00-02:00", new Date("2026-12-23T20:00:00Z"))).toBe(true);
});

describe("parseOpenHours", () => {
  test("reads start and end in minutes", () => {
    expect(parseOpenHours("18:00-02:00")).toEqual({ startMinutes: 1080, endMinutes: 120 });
  });

  test("throws on a bad format", () => {
    for (const bad of ["", "18:00", "25:00-02:00", "10:60-11:00", "10-11", "10:00 - 11:00"]) {
      expect(() => parseOpenHours(bad)).toThrow();
    }
    expect(() => isWithinListedHours("nonsense", at("12:00"))).toThrow();
  });
});

describe("acceptsOrders", () => {
  test("follows is_open", () => {
    expect(acceptsOrders({ isOpen: true })).toBe(true);
    expect(acceptsOrders({ isOpen: false })).toBe(false);
  });

  test("listed hours never block orders", () => {
    const restaurant = { isOpen: true, openHours: "10:00-23:00" };
    const time = at("04:00");
    expect(isWithinListedHours(restaurant.openHours, time)).toBe(false);
    expect(acceptsOrders(restaurant)).toBe(true);
  });
});
