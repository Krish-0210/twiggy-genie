import { describe, expect, test } from "vitest";
import { compactKey } from "@/server/domain/compact-key";

describe("compactKey", () => {
  test("lowercases and removes spaces, hyphens and underscores", () => {
    expect(compactKey(" Tree-Nut_X ")).toBe("treenutx");
  });

  test("joins words", () => {
    expect(compactKey("New Delhi")).toBe("newdelhi");
  });
});
