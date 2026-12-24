// Endpoint tests against the real running server: auth (401), Origin, statelessness, restarts
// and both kinds of client (2026-07-28 and the older initialize handshake).
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { describe, expect, it } from "vitest";
import { SERVER_INSTRUCTIONS } from "@/server/mcp/descriptions";
import { getTestDatabaseUrl } from "../integration/test-db";
import {
  baseUrl,
  checkConnection,
  connect,
  ERAS,
  expectEra,
  expectNoLeak,
  expireToken,
  logInToken,
  logOut,
  newEvalToken,
  rawMcpPost,
  signUpToken,
} from "./helpers";
import { freePort, startServer, stopServer } from "./server-process";

const LIST_TOOLS = { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} };

async function expect401(response: Response, invalidToken: boolean): Promise<void> {
  expect(response.status).toBe(401);
  const challenge = response.headers.get("www-authenticate") ?? "";
  expect(challenge.startsWith('Bearer realm="twiggy"')).toBe(true);
  if (invalidToken) expect(challenge).toContain('error="invalid_token"');
  const text = await response.text();
  expectNoLeak(text);
  const body = JSON.parse(text) as { jsonrpc: string; error: { code: number } };
  expect(body.jsonrpc).toBe("2.0");
  expect(body.error.code).toBe(-32001);
}

describe("the harness", () => {
  it("runs against the twiggy_test database", () => {
    expect(new URL(getTestDatabaseUrl()).pathname).toMatch(/_test$/);
    expect(baseUrl()).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  });
});

describe("401 for a missing or bad token", () => {
  it("no Authorization header", async () => {
    await expect401(await rawMcpPost({ body: LIST_TOOLS }), false);
  });

  it("a blank Bearer header", async () => {
    await expect401(await rawMcpPost({ authorization: "Bearer", body: LIST_TOOLS }), true);
  });

  it("a Basic header", async () => {
    await expect401(await rawMcpPost({ authorization: "Basic abc", body: LIST_TOOLS }), true);
  });

  it("a made-up token", async () => {
    await expect401(await rawMcpPost({ token: "tg_madeup", body: LIST_TOOLS }), true);
  });

  it("an expired token", async () => {
    const token = await newEvalToken();
    await expireToken(token);
    await expect401(await rawMcpPost({ token, body: LIST_TOOLS }), true);
  });

  it("a logged-out token", async () => {
    const token = await newEvalToken();
    await logOut(token);
    await expect401(await rawMcpPost({ token, body: LIST_TOOLS }), true);
  });

  it("a valid token sent only as a cookie", async () => {
    const token = await newEvalToken();
    await expect401(await rawMcpPost({ cookie: `twiggy_token=${token}`, body: LIST_TOOLS }), false);
  });
});

describe.each(ERAS)("the official client, %s era", (era) => {
  it("rejects a bad token", async () => {
    await expect(connect("tg_madeup", { era })).rejects.toThrow();
  });

  it("connects with an eval token and speaks its own handshake", async () => {
    const { client, sent } = await connect(await newEvalToken(), { era });
    try {
      expectEra(client, sent, era);
      expect(client.getServerVersion()?.name).toBe("twiggy");
      expect(client.getInstructions()).toBe(SERVER_INSTRUCTIONS);
      await checkConnection(client);
    } finally {
      await client.close();
    }
  });

  it("connects with a sign up token and a log in token", async () => {
    const signedUp = await signUpToken();
    const loggedIn = await logInToken(signedUp.email, signedUp.password);
    for (const token of [signedUp.token, loggedIn]) {
      const { client, sent } = await connect(token, { era });
      try {
        expectEra(client, sent, era);
        await checkConnection(client);
      } finally {
        await client.close();
      }
    }
  });

  it("is refused after its token expires mid-run", async () => {
    const token = await newEvalToken();
    const { client } = await connect(token, { era });
    try {
      await checkConnection(client);
      await expireToken(token);
      await expect(checkConnection(client)).rejects.toThrow();
    } finally {
      await client.close().catch(() => undefined);
    }
  });
});

describe("Origin (the server runs with MCP_ALLOWED_ORIGIN_HOSTNAMES=localhost,127.0.0.1,allowed.example)", () => {
  const ping = { jsonrpc: "2.0", id: 7, method: "ping" };

  it("an Origin that is not in the list gets 403", async () => {
    const token = await newEvalToken();
    const response = await rawMcpPost({ token, origin: "https://evil.example", body: ping });
    expect(response.status).toBe(403);
  });

  it("localhost is allowed", async () => {
    const token = await newEvalToken();
    const response = await rawMcpPost({ token, origin: `http://localhost:${new URL(baseUrl()).port}`, body: ping });
    expect(response.status).toBe(200);
  });

  it("a host added through env is allowed, with no code change", async () => {
    const token = await newEvalToken();
    const response = await rawMcpPost({ token, origin: "https://allowed.example", body: ping });
    expect(response.status).toBe(200);
  });

  it("no Origin connects (both eras of the official client send none)", async () => {
    const token = await newEvalToken();
    const response = await rawMcpPost({ token, body: ping });
    expect(response.status).toBe(200);
    for (const era of ERAS) {
      const { client } = await connect(token, { era });
      await client.close();
    }
  });
});

describe("stateless", () => {
  const initialize = {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "raw", version: "1" } },
  };

  it("a raw legacy initialize gives 200 and no session id", async () => {
    const token = await newEvalToken();
    const response = await rawMcpPost({ token, body: initialize });
    expect(response.status).toBe(200);
    expect(response.headers.get("mcp-session-id")).toBeNull();
    await response.text();
  });

  it("a ping with another id and no session header gives 200", async () => {
    const token = await newEvalToken();
    for (const id of [41, "abc"]) {
      const response = await rawMcpPost({ token, body: { jsonrpc: "2.0", id, method: "ping" } });
      expect(response.status).toBe(200);
      await response.text();
    }
  });

  it("GET and DELETE give 405", async () => {
    const token = await newEvalToken();
    for (const method of ["GET", "DELETE"]) {
      const response = await fetch(`${baseUrl()}/mcp`, {
        method,
        headers: { authorization: `Bearer ${token}`, accept: "application/json, text/event-stream" },
      });
      expect(response.status).toBe(405);
      await response.text();
    }
  });

  it("the same client keeps working after the server restarts", async () => {
    const databaseUrl = getTestDatabaseUrl();
    const port = await freePort();
    let server = await startServer({ port, databaseUrl });
    try {
      const token = await (await fetch(`${server.baseUrl}/api/eval/token`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 500 }),
      })).json().then((body: { token: string }) => body.token);

      const client = new Client(
        { name: "twiggy-test-restart", version: "1.0.0" },
        { versionNegotiation: { mode: { pin: "2026-07-28" } } },
      );
      await client.connect(
        new StreamableHTTPClientTransport(new URL(`${server.baseUrl}/mcp`), { authProvider: { token: async () => token } }),
      );
      await checkConnection(client);

      await stopServer(server);
      server = await startServer({ port, databaseUrl });

      // The same client object, with no new handshake.
      await checkConnection(client);
      await client.close();
    } finally {
      await stopServer(server);
    }
  });
});
