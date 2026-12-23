import { describe, expect, test } from "vitest";
import { CITY_CENTRES, defaultAddressFor, normalizeCity } from "@/server/domain/cities";
import { CITIES } from "@/server/domain/constants";

describe("normalizeCity", () => {
  test("ignores case and surrounding spaces", () => {
    expect(normalizeCity(" mumbai ")).toBe("Mumbai");
    expect(normalizeCity("BENGALURU")).toBe("Bengaluru");
  });

  test("accepts Bangalore for Bengaluru", () => {
    expect(normalizeCity("Bangalore")).toBe("Bengaluru");
    expect(normalizeCity(" BANGALORE ")).toBe("Bengaluru");
  });

  test("accepts Bombay for Mumbai", () => {
    expect(normalizeCity("bombay")).toBe("Mumbai");
  });

  test("accepts New Delhi for Delhi in any spacing", () => {
    expect(normalizeCity("New Delhi")).toBe("Delhi");
    expect(normalizeCity("new-delhi")).toBe("Delhi");
    expect(normalizeCity("NEWDELHI")).toBe("Delhi");
  });

  test("accepts Madras for Chennai and Poona for Pune", () => {
    expect(normalizeCity("Madras")).toBe("Chennai");
    expect(normalizeCity("poona")).toBe("Pune");
  });

  test("returns null for unknown cities", () => {
    expect(normalizeCity("Gotham")).toBeNull();
    expect(normalizeCity("Calcutta")).toBeNull();
  });
});

describe("city centres and default addresses", () => {
  test("every city has a centre and a default address", () => {
    for (const city of CITIES) {
      const centre = CITY_CENTRES[city];
      expect(centre).toBeDefined();
      expect(defaultAddressFor(city)).toEqual({
        line: `${city} city centre`,
        lat: centre.lat,
        lng: centre.lng,
      });
    }
  });
});

describe("inherited object keys are not cities", () => {
  test.each(["constructor", "toString", "__proto__", "hasOwnProperty"])("%s gives null", (input) => {
    expect(normalizeCity(input)).toBeNull();
  });
});
