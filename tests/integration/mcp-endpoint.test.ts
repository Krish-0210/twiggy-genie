// The /mcp route in-process: Origin, bearer auth, statelessness and the official client.
// The real-server tests (tests/mcp) repeat these over HTTP.
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { DELETE, GET, POST } from "@/app/mcp/route";
import { MCP_MAX_REQUESTS_PER_MINUTE, mcpLimiter } from "@/server/lib/rate-limit";
import { issueToken } from "@/server/services/auth";
import { makeUser } from "./helpers";

const URL_MCP = "http://localhost/mcp";
const TOOLS_LIST = { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} };
const LEGACY_INITIALIZE = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "raw-test", version: "1.0.0" } },
};

let token: string;

beforeAll(async () => {
  ({ token } = await makeUser());
});

afterEach(() => {
  vi.unstubAllEnvs();
});

function mcpRequest(
  options: { authorization?: string; origin?: string; cookie?: string; body?: unknown; method?: string } = {},
): Request {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  if (options.authorization !== undefined) headers.authorization = options.authorization;
  if (options.origin !== undefined) headers.origin = options.origin;
  if (options.cookie !== undefined) headers.cookie = options.cookie;
  const method = options.method ?? "POST";
  const body = method === "POST" ? JSON.stringify(options.body ?? TOOLS_LIST) : undefined;
  return new Request(URL_MCP, { method, headers, body });
}

async function expect401(response: Response, challenge: string) {
  expect(response.status).toBe(401);
  expect(response.headers.get("www-authenticate")).toBe(challenge);
  expect(response.headers.get("content-type")).toContain("application/json");
  const body = await response.json();
  expect(body.jsonrpc).toBe("2.0");
  expect(body.error.code).toBe(-32001);
  expect(body).not.toHaveProperty("id");
  return body;
}

describe("bearer auth on /mcp", () => {
  it("no Authorization header gives 401 with a plain challenge", async () => {
    const body = await expect401(await POST(mcpRequest()), 'Bearer realm="twiggy"');
    expect(body.error.message).toBe(
      "Missing bearer token. Send Authorization: Bearer <token>. Get a test token with POST /api/eval/token.",
    );
  });

  it("an unknown token gives 401 invalid_token", async () => {
    const body = await expect401(
      await POST(mcpRequest({ authorization: "Bearer tg_unknown" })),
      'Bearer realm="twiggy", error="invalid_token"',
    );
    expect(body.error.message).toBe(
      "Invalid or expired token. Get a new token with POST /api/eval/token or by logging in.",
    );
  });

  it("another scheme (Basic) gives 401 invalid_token", async () => {
    await expect401(await POST(mcpRequest({ authorization: "Basic x" })), 'Bearer realm="twiggy", error="invalid_token"');
  });

  it("a valid token sent only as the cookie gives 401", async () => {
    await expect401(await POST(mcpRequest({ cookie: `twiggy_token=${token}` })), 'Bearer realm="twiggy"');
  });

  it("GET without a token also gives 401", async () => {
    await expect401(await GET(mcpRequest({ method: "GET" })), 'Bearer realm="twiggy"');
  });
});

describe("Origin on /mcp", () => {
  it("a present Origin that is not allowed gives 403", async () => {
    const response = await POST(mcpRequest({ authorization: `Bearer ${token}`, origin: "https://evil.example" }));
    expect(response.status).toBe(403);
  });

  it("a localhost Origin with a port is allowed", async () => {
    const response = await POST(
      mcpRequest({ authorization: `Bearer ${token}`, origin: "http://localhost:3000", body: LEGACY_INITIALIZE }),
    );
    expect(response.status).not.toBe(403);
    expect(response.status).toBe(200);
  });

  it("the allowlist comes from MCP_ALLOWED_ORIGIN_HOSTNAMES, with no code change", async () => {
    vi.stubEnv("MCP_ALLOWED_ORIGIN_HOSTNAMES", "localhost,twiggy.example.com");
    const allowed = await POST(
      mcpRequest({ authorization: `Bearer ${token}`, origin: "https://twiggy.example.com", body: LEGACY_INITIALIZE }),
    );
    expect(allowed.status).not.toBe(403);
    const evil = await POST(mcpRequest({ authorization: `Bearer ${token}`, origin: "https://evil.example" }));
    expect(evil.status).toBe(403);
  });

  it("an Origin is checked before the token, so a bad Origin is 403 even without a token", async () => {
    const response = await POST(mcpRequest({ origin: "https://evil.example" }));
    expect(response.status).toBe(403);
  });

  it("no Origin header with a valid token is not 403", async () => {
    const response = await POST(mcpRequest({ authorization: `Bearer ${token}`, body: LEGACY_INITIALIZE }));
    expect(response.status).not.toBe(403);
  });
});

describe("stateless handler", () => {
  it("a raw legacy initialize gives 200 with no session id", async () => {
    const response = await POST(mcpRequest({ authorization: `Bearer ${token}`, body: LEGACY_INITIALIZE }));
    expect(response.status).toBe(200);
    expect(response.headers.get("mcp-session-id")).toBeNull();
    const text = await response.text();
    expect(text).toContain('"name":"twiggy"');
  });

  it("GET and DELETE with a valid token give 405", async () => {
    expect((await GET(mcpRequest({ authorization: `Bearer ${token}`, method: "GET" }))).status).toBe(405);
    expect((await DELETE(mcpRequest({ authorization: `Bearer ${token}`, method: "DELETE" }))).status).toBe(405);
  });
});

// The limiter is filled directly, so the tests do not send 300 requests. Each test uses its own
// user, so the other tests in this file are not limited.
function useUpLimit(userId: string) {
  for (let i = 0; i < MCP_MAX_REQUESTS_PER_MINUTE; i++) mcpLimiter.hit(userId);
}

describe("rate limit on /mcp", () => {
  it("answers 429 with Retry-After when the user has used up the limit", async () => {
    const limited = await makeUser();
    useUpLimit(limited.user.id);

    const response = await POST(mcpRequest({ authorization: `Bearer ${limited.token}` }));
    expect(response.status).toBe(429);
    expect(response.headers.get("content-type")).toContain("application/json");
    const seconds = Number(response.headers.get("retry-after"));
    expect(seconds).toBeGreaterThanOrEqual(1);
    expect(seconds).toBeLessThanOrEqual(60);
    expect(await response.json()).toEqual({
      jsonrpc: "2.0",
      error: {
        code: -32005,
        message: `Too many requests: at most 300 a minute per user. Try again in ${seconds} seconds.`,
      },
    });
  });

  it("is shared by all tokens of one user, and not with other users", async () => {
    const limited = await makeUser();
    const secondToken = await issueToken(limited.user.id);
    useUpLimit(limited.user.id);

    expect((await POST(mcpRequest({ authorization: `Bearer ${secondToken}` }))).status).toBe(429);
    const other = await makeUser();
    const response = await POST(mcpRequest({ authorization: `Bearer ${other.token}`, body: LEGACY_INITIALIZE }));
    expect(response.status).toBe(200);
  });

  it("still answers 401 to a bad token and 403 to a bad Origin", async () => {
    const limited = await makeUser();
    useUpLimit(limited.user.id);

    await expect401(
      await POST(mcpRequest({ authorization: "Bearer tg_unknown" })),
      'Bearer realm="twiggy", error="invalid_token"',
    );
    const evil = await POST(
      mcpRequest({ authorization: `Bearer ${limited.token}`, origin: "https://evil.example" }),
    );
    expect(evil.status).toBe(403);
  });

  it("makes the official client reject instead of hanging", async () => {
    const limited = await makeUser();
    useUpLimit(limited.user.id);
    const client = new Client({ name: "twiggy-test", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(new URL(URL_MCP), {
      authProvider: { token: async () => limited.token },
      fetch: (url, init) => POST(new Request(url, init)),
    });
    await expect(client.connect(transport)).rejects.toThrow();
    await client.close();
  });
});

describe("the official MCP client, in-process", () => {
  it("connects with the token, sees the twiggy server and pings", async () => {
    const client = new Client({ name: "twiggy-test", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(new URL(URL_MCP), {
      authProvider: { token: async () => token },
      fetch: (url, init) => POST(new Request(url, init)),
    });
    await client.connect(transport);
    try {
      expect(client.getServerVersion()?.name).toBe("twiggy");
      await expect(client.ping()).resolves.toBeDefined();
    } finally {
      await client.close();
    }
  });

  it("rejects with a bad token", async () => {
    const client = new Client({ name: "twiggy-test", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(new URL(URL_MCP), {
      authProvider: { token: async () => "tg_madeup" },
      fetch: (url, init) => POST(new Request(url, init)),
    });
    await expect(client.connect(transport)).rejects.toThrow();
    await client.close();
  });
});
