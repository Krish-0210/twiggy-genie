import { describe, expect, test, vi } from "vitest";
import { badRequest, ERROR_INFO, refuse, tooManyAttempts, unauthorized } from "@/server/errors";
import { handleRoute, readJsonBody } from "@/server/http/route";
import { allergenListSchema } from "@/server/schemas/fields";

describe("handleRoute", () => {
  test("an AppError maps to its status and body", async () => {
    const response = await handleRoute(async () => {
      throw badRequest("nope");
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: { code: "BAD_REQUEST", message: "nope" } });
  });

  test("a refusal includes its default next step", async () => {
    const response = await handleRoute(async () => {
      throw refuse("CART_CHANGED", "x");
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: { code: "CART_CHANGED", message: "x", next_step: ERROR_INFO.CART_CHANGED.nextStep },
    });
  });

  test("a refusal can carry a specific next step", async () => {
    const response = await handleRoute(async () => {
      throw refuse("DIFFERENT_RESTAURANT", "x", "custom step");
    });
    expect((await response.json()).error.next_step).toBe("custom step");
  });

  test("a stage 1 error has no next_step key", async () => {
    const response = await handleRoute(async () => {
      throw unauthorized();
    });
    expect(await response.json()).toEqual({ error: { code: "UNAUTHORIZED", message: "Unauthorized" } });
  });

  test("tooManyAttempts maps to 429 with Retry-After", async () => {
    const response = await handleRoute(async () => {
      throw tooManyAttempts(120);
    });
    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("120");
  });

  test("a ZodError maps to 400 and names the bad value", async () => {
    const response = await handleRoute(async () => {
      allergenListSchema.parse(["kiwi"]);
      return new Response("ok");
    });
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error.code).toBe("VALIDATION_ERROR");
    expect(body.error.message).toContain("kiwi");
  });

  test("an unknown error maps to a generic 500", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await handleRoute(async () => {
      throw new Error("secret detail");
    });
    spy.mockRestore();
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body.error.message).toBe("Something went wrong");
    expect(JSON.stringify(body)).not.toContain("secret detail");
  });

  test("readJsonBody rejects a body that is not JSON", async () => {
    const request = new Request("http://localhost/x", { method: "POST", body: "not json" });
    await expect(readJsonBody(request)).rejects.toMatchObject({ status: 400 });
  });
});
