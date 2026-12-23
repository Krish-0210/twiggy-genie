// Proves createEvalUser is all-or-nothing. The token module is replaced so storing the token
// fails after the user row has been inserted; the transaction must roll the user back.
import { describe, expect, it, vi } from "vitest";
import { createEvalUser } from "@/server/services/eval";
import { countUsers } from "./helpers";

vi.mock("@/server/lib/token", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/server/lib/token")>();
  return {
    ...original,
    tokenExpiry: () => {
      throw new Error("simulated failure while storing the token");
    },
  };
});

describe("createEvalUser", () => {
  it("leaves no user behind when the token cannot be stored", async () => {
    const before = await countUsers();
    await expect(
      createEvalUser({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 }),
    ).rejects.toThrow("simulated failure");
    expect(await countUsers()).toBe(before);
  });
});
