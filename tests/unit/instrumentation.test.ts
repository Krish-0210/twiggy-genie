import { afterEach, expect, test, vi } from "vitest";
import { register } from "@/instrumentation";
import { getDummyPasswordHash } from "@/server/lib/password";

afterEach(() => {
  vi.unstubAllEnvs();
});

test("register builds the dummy hash at server start", async () => {
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  await register();
  const hash = await getDummyPasswordHash();
  expect(hash.startsWith("scrypt:")).toBe(true);
});

test("register does nothing outside the Node.js runtime", async () => {
  vi.stubEnv("NEXT_RUNTIME", "edge");
  await expect(register()).resolves.toBeUndefined();
});
