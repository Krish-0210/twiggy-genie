import { describe, expect, it } from "vitest";
import { loginPath, safeNextPath } from "@/client/safe-next";

describe("safeNextPath", () => {
  it.each(["/", "/chat", "/orders/3f0c", "/orders?tab=live#top", "/profile?name=a%20b"])("keeps %s", (path) => {
    expect(safeNextPath(path)).toBe(path);
  });

  it.each([
    ["another site without a scheme", "//evil.com"],
    ["a backslash", "/\\evil"],
    ["a backslash first", "\\\\evil.com"],
    ["https", "https://evil.com"],
    ["a scheme alone", "https:"],
    ["a script", "javascript:alert(1)"],
    ["an encoded address", "%2F%2Fevil.com"],
    ["a dot that hides two slashes", "/.//evil.com"],
    ["a tab, which browsers drop", "/\t/evil.com"],
    ["a line break, which browsers drop", "/\n/evil.com"],
    ["a space first", " /chat"],
    ["a relative path", "chat"],
    ["an empty value", ""],
    ["no value", undefined],
    ["the same parameter twice", ["/orders", "/chat"]],
  ])("refuses %s", (_name, value) => {
    expect(safeNextPath(value)).toBe("/chat");
  });

  it("never leaves the site, also with encoded slashes", () => {
    const url = new URL(safeNextPath("/%2Fevil.com"), "https://twiggy.example");
    expect(url.origin).toBe("https://twiggy.example");
  });
});

describe("loginPath", () => {
  it("encodes the path to come back to", () => {
    expect(loginPath("/profile")).toBe("/login?next=%2Fprofile");
    expect(loginPath("/orders?a=1&b=2")).toBe("/login?next=%2Forders%3Fa%3D1%26b%3D2");
  });

  it("does not carry an unsafe path", () => {
    expect(loginPath("//evil.com")).toBe("/login?next=%2Fchat");
  });
});
