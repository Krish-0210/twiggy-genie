import { describe, expect, test } from "vitest";
import { CITY_CENTRES } from "@/server/domain/cities";
import { cartEtaMinutes, etaMinutes, haversineKm, roundKm, travelMinutes } from "@/server/domain/eta";

describe("haversineKm", () => {
  test("the same point is 0 km", () => {
    expect(haversineKm(CITY_CENTRES.Pune, CITY_CENTRES.Pune)).toBe(0);
  });

  test("Bengaluru to Mumbai is about 845 km", () => {
    const km = haversineKm(CITY_CENTRES.Bengaluru, CITY_CENTRES.Mumbai);
    expect(Math.abs(km - 845) / 845).toBeLessThan(0.01);
  });
});

describe("etaMinutes", () => {
  test("10 km at 20 km/h is 30 travel minutes", () => {
    expect(travelMinutes(10)).toBe(30);
    expect(etaMinutes(15, 10)).toBe(45);
  });

  test("rounds up to a whole minute", () => {
    expect(etaMinutes(10, 0.1)).toBe(11);
  });

  test("is just the prep time at 0 km", () => {
    expect(etaMinutes(20, 0)).toBe(20);
  });
});

describe("roundKm", () => {
  test("rounds to 1 decimal place", () => {
    expect(roundKm(3.14159)).toBe(3.1);
    expect(roundKm(2.96)).toBe(3);
  });
});

describe("cartEtaMinutes", () => {
  test("the slowest dish decides", () => {
    expect(cartEtaMinutes([10, 25, 18], 10)).toBe(55);
  });
});
