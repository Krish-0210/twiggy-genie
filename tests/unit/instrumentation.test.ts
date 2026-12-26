import { afterEach, expect, test, vi } from "vitest";
import { register } from "@/instrumentation";
import { getDummyPasswordHash } from "@/server/lib/password";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

test("register builds the dummy hash at server start", async () => {
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  vi.stubEnv("DATABASE_URL", "postgres://user:pass@localhost:5432/dummy"); // the Gemini key is blank
  await register();
  const hash = await getDummyPasswordHash();
  expect(hash.startsWith("scrypt:")).toBe(true);
});

test("register stops the server when a variable is missing", async () => {
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  vi.stubEnv("DATABASE_URL", undefined);
  const exit = vi.spyOn(process, "exit").mockImplementation((() => {}) as never);
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  await register();
  expect(exit.mock.calls).toEqual([[1]]);
  expect(log.mock.calls.flat().join("\n")).toContain("DATABASE_URL is missing");
});

test("register does nothing outside the Node.js runtime", async () => {
  vi.stubEnv("NEXT_RUNTIME", "edge");
  await expect(register()).resolves.toBeUndefined();
});
