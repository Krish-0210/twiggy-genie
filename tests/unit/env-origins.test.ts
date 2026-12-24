import { afterEach, describe, expect, test, vi } from "vitest";
import { getEnv } from "@/server/env";

function withOrigins(value: string | undefined) {
  vi.stubEnv("DATABASE_URL", "postgres://user:pass@localhost:5432/dummy");
  vi.stubEnv("MCP_ALLOWED_ORIGIN_HOSTNAMES", value);
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("MCP_ALLOWED_ORIGIN_HOSTNAMES", () => {
  test("unset gives the localhost default", () => {
    withOrigins(undefined);
    expect(getEnv().MCP_ALLOWED_ORIGIN_HOSTNAMES).toEqual(["localhost", "127.0.0.1", "[::1]"]);
  });

  test("splits on commas, trims and drops empty entries", () => {
    withOrigins(" localhost , twiggy.example.com ,");
    expect(getEnv().MCP_ALLOWED_ORIGIN_HOSTNAMES).toEqual(["localhost", "twiggy.example.com"]);
  });

  test.each(["https://twiggy.example.com", "twiggy.example.com:443", "twiggy.example.com/mcp", "*", "*.example.com", " , "])(
    "%j is refused with a message naming the variable",
    (value) => {
      withOrigins(value);
      expect(() => getEnv()).toThrow(/MCP_ALLOWED_ORIGIN_HOSTNAMES/);
      expect(() => getEnv()).toThrow(/use bare hostnames such as twiggy\.example\.com, with no scheme, port or path/);
    },
  );
});
