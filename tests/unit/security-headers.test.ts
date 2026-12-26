import { afterEach, describe, expect, it, vi } from "vitest";
import nextConfig from "../../next.config";

afterEach(() => vi.unstubAllEnvs());

async function headersIn(mode: "production" | "development" | "test") {
  vi.stubEnv("NODE_ENV", mode);
  const rules = await nextConfig.headers!();
  expect(rules.map((rule) => rule.source)).toEqual(["/:path*"]);
  return new Map(rules[0].headers.map(({ key, value }) => [key, value]));
}

describe("security headers", () => {
  it.each(["production", "development", "test"] as const)("are sent in %s", async (mode) => {
    const headers = await headersIn(mode);
    expect(headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(headers.get("X-Frame-Options")).toBe("DENY");
    expect(headers.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    // The profile page needs the location, and the chat needs the microphone.
    expect(headers.get("Permissions-Policy")).toBe(
      "camera=(), microphone=(self), payment=(), usb=(), geolocation=(self)",
    );
  });

  it("has a content security policy in production only", async () => {
    const policy = (await headersIn("production")).get("Content-Security-Policy");
    expect(policy).toContain("default-src 'self'");
    expect(policy).toContain("worker-src 'self'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).not.toContain("unsafe-eval");
    expect(policy).not.toContain("upgrade-insecure-requests");

    expect((await headersIn("development")).has("Content-Security-Policy")).toBe(false);
  });

  it("leaves caching and HSTS alone", async () => {
    const headers = await headersIn("production");
    expect(headers.has("Cache-Control")).toBe(false);
    expect(headers.has("Strict-Transport-Security")).toBe(false);
  });

  it("does not name the framework", () => {
    expect(nextConfig.poweredByHeader).toBe(false);
  });
});
