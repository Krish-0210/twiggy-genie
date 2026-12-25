import { describe, expect, it } from "vitest";
import {
  draftErrors,
  draftFrom,
  errorsFor,
  isEmail,
  isFarFromCity,
  parseBudget,
  pinLabel,
  profileChanges,
  type Draft,
  type SavedProfile,
} from "@/client/profile/changes";
import { CITY_CENTRES } from "@/server/domain/cities";

const saved: SavedProfile = {
  name: "Asha",
  email: "asha@example.com",
  city: "Bengaluru",
  diet: "veg",
  allergens: ["peanut"],
  default_budget: 500,
  address: { line: "12 Church Street", lat: 12.975, lng: 77.6 },
};

const edited = (changes: Partial<Draft>): Draft => ({ ...draftFrom(saved), ...changes });
const changesFor = (changes: Partial<Draft>) => profileChanges(saved, edited(changes));
const mumbai = CITY_CENTRES.Mumbai;

describe("profileChanges", () => {
  it("is empty when nothing was edited, or edited back", () => {
    expect(changesFor({})).toEqual({});
    expect(
      changesFor({ name: " Asha ", budget: "500", line: "12 Church Street ", allergens: ["peanut"] }),
    ).toEqual({});
  });

  it("sends only the fields that differ", () => {
    expect(changesFor({ name: "Ravi" })).toEqual({ name: "Ravi" });
    expect(changesFor({ diet: "jain" })).toEqual({ diet: "jain" });
    expect(changesFor({ allergens: [] })).toEqual({ allergens: [] });
    expect(changesFor({ budget: "1,200" })).toEqual({ default_budget: 1200 });
  });

  it("keeps the saved pin for a new address line", () => {
    expect(changesFor({ line: "4 Museum Road" })).toEqual({
      address: { line: "4 Museum Road", lat: 12.975, lng: 77.6 },
    });
  });

  it("sends no address for a new city alone", () => {
    expect(changesFor({ city: "Mumbai" })).toEqual({ city: "Mumbai" });
  });

  it("puts a new line in a new city at its centre, not at the old pin", () => {
    expect(changesFor({ city: "Mumbai", line: "1 Marine Drive" })).toEqual({
      city: "Mumbai",
      address: { line: "1 Marine Drive", ...mumbai },
    });
  });

  it("sends the chosen pin", () => {
    const pin = { kind: "location" as const, lat: 12.9, lng: 77.5 };
    expect(changesFor({ pin })).toEqual({ address: { line: "12 Church Street", lat: 12.9, lng: 77.5 } });
    expect(changesFor({ pin: { kind: "centre" } })).toEqual({
      address: { line: "12 Church Street", ...CITY_CENTRES.Bengaluru },
    });
    expect(changesFor({ city: "Mumbai", pin: { kind: "centre" } })).toEqual({
      city: "Mumbai",
      address: { line: "Mumbai city centre", ...mumbai },
    });
  });
});

describe("the pin", () => {
  it("has a name instead of coordinates", () => {
    expect(pinLabel(saved, edited({}))).toBe("Saved pin");
    expect(pinLabel(saved, edited({ city: "Mumbai" }))).toBe("City centre");
    expect(pinLabel(saved, edited({ pin: { kind: "centre" } }))).toBe("City centre");
    expect(pinLabel(saved, edited({ pin: { kind: "location", lat: 1, lng: 2 } }))).toBe("My location");
  });

  it("knows when it is more than 50 km from the city", () => {
    expect(isFarFromCity({ lat: 12.975, lng: 77.6 }, "Bengaluru")).toBe(false);
    expect(isFarFromCity(mumbai, "Bengaluru")).toBe(true);
  });
});

describe("field checks", () => {
  it("accepts a budget of 1 to 1,00,000 whole rupees", () => {
    expect(parseBudget("1")).toBe(1);
    expect(parseBudget("1,00,000")).toBe(100000);
    for (const text of ["", "0", "100001", "12.5", "-3", "abc", "1e3"]) expect(parseBudget(text)).toBeNull();
  });

  it("finds typing mistakes", () => {
    expect(isEmail(" a@b.co ")).toBe(true);
    expect(isEmail("a@b")).toBe(false);
    expect(Object.keys(draftErrors(saved, edited({ name: " ", budget: "0", line: "" })))).toEqual([
      "name",
      "default_budget",
      "address",
    ]);
    expect(draftErrors(saved, edited({ city: "Mumbai", line: "" }))).toEqual({});
  });

  it("maps the server's field names, and ignores unknown ones", () => {
    expect(Object.keys(errorsFor(["email", "user_id"]))).toEqual(["email"]);
  });
});
