import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, request } from "@/client/api";

const fetchMock = vi.fn<typeof fetch>();
const assign = vi.fn();

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("window", { location: { pathname: "/orders", search: "?a=1", assign } });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

function errorAnswer(status: number, code: string, extra = {}, headers = {}): Response {
  return Response.json({ error: { code, message: "words", ...extra } }, { status, headers });
}

async function failure(call: Promise<unknown>): Promise<ApiError> {
  const error = await call.then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(ApiError);
  return error as ApiError;
}

describe("request", () => {
  it("sends JSON with the cookie and returns the data", async () => {
    fetchMock.mockResolvedValue(Response.json({ id: 1 }));
    expect(await request("/api/profile", { method: "PATCH", body: { city: "Pune" } })).toEqual({ id: 1 });
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      "/api/profile",
      expect.objectContaining({
        method: "PATCH",
        body: '{"city":"Pune"}',
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
      }),
    );
  });

  it("sends no body or content type without a body", async () => {
    fetchMock.mockResolvedValue(Response.json({}));
    await request("/api/cart");
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: "GET", body: undefined, headers: undefined });
  });

  it("returns undefined for 204", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    expect(await request("/api/chat", { method: "DELETE" })).toBeUndefined();
  });

  it("throws the server's code, message and Retry-After", async () => {
    fetchMock.mockResolvedValue(errorAnswer(429, "CHAT_RATE_LIMITED", {}, { "Retry-After": "42" }));
    expect(await failure(request("/api/chat"))).toMatchObject({
      status: 429,
      code: "CHAT_RATE_LIMITED",
      message: "words",
      retryAfterSeconds: 42,
      fields: [],
    });
    expect(assign).not.toHaveBeenCalled();
  });

  it("names each refused field once", async () => {
    const details = [{ path: ["email"] }, { path: ["email"] }, { path: ["allergens", 0] }, { path: [] }];
    fetchMock.mockResolvedValue(errorAnswer(400, "VALIDATION_ERROR", { details }));
    expect((await failure(request("/api/auth/signup"))).fields).toEqual(["email", "allergens"]);
  });

  it("gives an error page that is not JSON a safe code", async () => {
    fetchMock.mockResolvedValue(new Response("<h1>Bad gateway</h1>", { status: 502 }));
    expect(await failure(request("/api/cart"))).toMatchObject({
      status: 502,
      code: "INTERNAL_ERROR",
      retryAfterSeconds: null,
    });
  });

  it("calls a failed connection NETWORK", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    expect(await failure(request("/api/cart"))).toMatchObject({ status: 0, code: "NETWORK" });
  });

  it("calls an answer that breaks off NETWORK", async () => {
    fetchMock.mockResolvedValue(new Response('{"items": ['));
    expect((await failure(request("/api/cart"))).code).toBe("NETWORK");
  });

  it("does not turn the caller's own stop into an error of ours", async () => {
    const controller = new AbortController();
    controller.abort();
    const stopped = new DOMException("stopped", "AbortError");
    fetchMock.mockRejectedValue(stopped);
    await expect(request("/api/cart", { signal: controller.signal })).rejects.toBe(stopped);
  });

  it("goes to log in after a 401, with the way back", async () => {
    fetchMock.mockResolvedValue(errorAnswer(401, "UNAUTHORIZED"));
    expect((await failure(request("/api/orders"))).status).toBe(401);
    expect(assign).toHaveBeenCalledExactlyOnceWith("/login?next=%2Forders%3Fa%3D1");
  });

  it("stays on the log in form after a 401 there", async () => {
    fetchMock.mockResolvedValue(errorAnswer(401, "UNAUTHORIZED"));
    const call = request("/api/auth/login", { method: "POST", body: {}, loginOn401: false });
    expect((await failure(call)).code).toBe("UNAUTHORIZED");
    expect(assign).not.toHaveBeenCalled();
  });
});
