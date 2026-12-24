// Helpers for the MCP tests. They talk to the real server that global setup started.
import { randomUUID } from "node:crypto";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { count, eq } from "drizzle-orm";
import { expect, inject } from "vitest";
import { getDb } from "@/server/db";
import { accessTokens, orders } from "@/server/db/schema";
import { ERROR_INFO, nextStepFor, type ErrorCode } from "@/server/errors";
import { hashToken } from "@/server/lib/token";
import { formatToolErrorText } from "@/server/mcp/results";

export function baseUrl(): string {
  return inject("mcpBaseUrl");
}

export type Profile = { diet: string; allergens: string[]; city: string; budget: number };

const DEFAULT_PROFILE: Profile = { diet: "nonveg", allergens: [], city: "Bengaluru", budget: 500 };

// A real POST /api/eval/token. Defaults: nonveg, no allergens, Bengaluru, budget 500.
export async function newEvalToken(profile: Partial<Profile> = {}): Promise<string> {
  const response = await fetch(`${baseUrl()}/api/eval/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...DEFAULT_PROFILE, ...profile }),
  });
  expect(response.status).toBe(200);
  const body = (await response.json()) as { token: string };
  return body.token;
}

// A real POST /api/auth/signup with a unique email. Also returns the credentials, so a test can
// log in with them.
export async function signUpToken(): Promise<{ token: string; email: string; password: string }> {
  const email = `mcp-${randomUUID()}@test.local`;
  const password = "correct-horse-battery";
  const response = await fetch(`${baseUrl()}/api/auth/signup`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password, name: "MCP Tester", city: "Bengaluru", diet: "nonveg" }),
  });
  expect(response.status).toBe(201);
  const body = (await response.json()) as { token: string };
  return { token: body.token, email, password };
}

export async function logInToken(email: string, password: string): Promise<string> {
  const response = await fetch(`${baseUrl()}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  expect(response.status).toBe(200);
  const body = (await response.json()) as { token: string };
  return body.token;
}

export async function logOut(token: string): Promise<void> {
  const response = await fetch(`${baseUrl()}/api/auth/logout`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
  });
  expect(response.status).toBeLessThan(300);
}

// legacy: the 2025-style client, which starts with `initialize`.
// modern: a client pinned to protocol revision 2026-07-28.
export const ERAS = ["legacy", "modern"] as const;
export type Era = (typeof ERAS)[number];

export type SentRequest = {
  // The JSON-RPC method of the request body, or "batch".
  method: string;
  // The MCP-Protocol-Version request header, or null when the client sent none.
  protocolVersionHeader: string | null;
  // The protocol version in params._meta of the request body, or null.
  protocolVersionMeta: string | null;
  status: number;
};

const META_VERSION_KEY = "io.modelcontextprotocol/protocolVersion";

function describeBody(body: unknown): { method: string; meta: string | null } {
  if (typeof body !== "string") return { method: "unknown", meta: null };
  try {
    const parsed: unknown = JSON.parse(body);
    if (Array.isArray(parsed)) return { method: "batch", meta: null };
    const message = parsed as { method?: string; params?: { _meta?: Record<string, unknown> } };
    const meta = message.params?._meta?.[META_VERSION_KEY];
    return { method: message.method ?? "response", meta: typeof meta === "string" ? meta : null };
  } catch {
    return { method: "unknown", meta: null };
  }
}

// Connects an official client to /mcp. The recording fetch notes the method and protocol
// version of every POST, so a test can prove which handshake the client really used.
// It never records the Authorization header, so the token is never kept.
export async function connect(token: string, options: { era?: Era } = {}) {
  const era = options.era ?? "legacy";
  const sent: SentRequest[] = [];

  const recordingFetch = async (url: string | URL, init?: RequestInit): Promise<Response> => {
    const response = await fetch(url, init);
    if (init?.method === "POST") {
      const { method, meta } = describeBody(init.body);
      sent.push({
        method,
        protocolVersionHeader: new Headers(init.headers).get("mcp-protocol-version"),
        protocolVersionMeta: meta,
        status: response.status,
      });
    }
    return response;
  };

  const client =
    era === "modern"
      ? // This client speaks only 2026-07-28 and never falls back to initialize.
        new Client({ name: "twiggy-test-modern", version: "1.0.0" }, { versionNegotiation: { mode: { pin: "2026-07-28" } } })
      : // The client default: the 2025-style initialize handshake (the older-client path).
        new Client({ name: "twiggy-test-legacy", version: "1.0.0" });

  const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl()}/mcp`), {
    authProvider: { token: async () => token },
    fetch: recordingFetch,
  });
  await client.connect(transport);
  return { client, sent };
}

// Proves which handshake a client used, from what it really sent.
export function expectEra(client: Client, sent: SentRequest[], era: Era): void {
  expect(sent.length).toBeGreaterThan(0);
  if (era === "legacy") {
    expect(sent[0].method).toBe("initialize");
    expect(client.getNegotiatedProtocolVersion()).not.toBe("2026-07-28");
  } else {
    expect(sent.map((request) => request.method)).not.toContain("initialize");
    expect(sent[0].method).toBe("server/discover");
    // The modern client carries its version in the header and in params._meta.
    expect(sent[0].protocolVersionHeader).toBe("2026-07-28");
    expect(sent[0].protocolVersionMeta).toBe("2026-07-28");
    expect(client.getNegotiatedProtocolVersion()).toBe("2026-07-28");
  }
}

// A request that really reaches the server in either era. The modern client refuses `ping` on
// the client side, and listTools sends nothing while the server has no tools, so the modern
// check is server/discover. Once the 8 tools exist, later tests use listTools too.
export async function checkConnection(client: Client): Promise<void> {
  if (client.getProtocolEra() === "modern") await client.discover();
  else await client.ping();
}

export type ToolCallResult = {
  isError: boolean;
  text: string;
  structured: Record<string, unknown> | undefined;
  raw: unknown;
};

export async function call(client: Client, name: string, args: Record<string, unknown> = {}): Promise<ToolCallResult> {
  const raw = await client.callTool({ name, arguments: args });
  const content = (raw.content ?? []) as { type: string; text?: string }[];
  const text = content
    .filter((block) => block.type === "text")
    .map((block) => block.text ?? "")
    .join("\n");
  return {
    isError: raw.isError === true,
    text,
    structured: raw.structuredContent as Record<string, unknown> | undefined,
    raw,
  };
}

// The exact text a tool error must have (see "Tool error text format" in the plan).
// Without a nextStep, a code from ERROR_INFO expects its default next step (as refuse() gives
// it), and any other code expects its fallback next step.
export function expectedErrorText(code: string, message: string, nextStep?: string): string {
  const defaultNextStep = Object.hasOwn(ERROR_INFO, code) ? ERROR_INFO[code as ErrorCode].nextStep : undefined;
  return formatToolErrorText(code, message, nextStepFor(code, nextStep ?? defaultNextStep));
}

const SERVER_INFO_META_KEY = "io.modelcontextprotocol/serverInfo";

// A tool error is exactly one text block with that exact text, and nothing else carries it:
// no structuredContent and no _meta of ours. The modern protocol (2026-07-28) stamps the
// server's name and version into the _meta of every result; that is the SDK's own protocol
// field, so for the modern era _meta must be exactly that and nothing more.
export function expectToolErrorResult(result: ToolCallResult, expectedText: string, era: Era): void {
  expect(result.isError).toBe(true);
  const raw = result.raw as { content: unknown[]; structuredContent?: unknown; _meta?: unknown };
  expect(raw.content).toHaveLength(1);
  expect(raw.structuredContent).toBeUndefined();
  if (era === "modern") {
    expect(raw._meta).toEqual({ [SERVER_INFO_META_KEY]: { name: "twiggy", version: "1.0.0" } });
  } else {
    expect(raw._meta).toBeUndefined();
  }
  expect(result.text).toBe(expectedText);
  expectNoLeak(result.text);
}

export function parseToolError(text: string): { code: string; message: string; next_step: string } {
  const match = /^Error code: (.+)\nMessage: ([\s\S]+)\nNext step: ([\s\S]+)$/.exec(text);
  if (!match) throw new Error(`Not a three-line tool error text: ${text}`);
  return { code: match[1], message: match[2], next_step: match[3] };
}

type RawPostOptions = { token?: string; authorization?: string; origin?: string; cookie?: string; body: unknown };

// A plain POST to /mcp, for tests of auth, Origin and statelessness.
export async function rawMcpPost(options: RawPostOptions): Promise<Response> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  if (options.authorization !== undefined) headers.authorization = options.authorization;
  if (options.origin) headers.origin = options.origin;
  if (options.cookie) headers.cookie = options.cookie;
  return fetch(`${baseUrl()}/mcp`, { method: "POST", headers, body: JSON.stringify(options.body) });
}

// Makes a token expire now, so expiry tests need no clock change in production code.
export async function expireToken(token: string): Promise<void> {
  const rows = await getDb()
    .update(accessTokens)
    .set({ expiresAt: new Date(Date.now() - 1000) })
    .where(eq(accessTokens.tokenHash, hashToken(token)))
    .returning({ id: accessTokens.id });
  expect(rows).toHaveLength(1);
}

// An error text for a client must never show internals.
export function expectNoLeak(text: string): void {
  const lower = text.toLowerCase();
  for (const word of [" at ", "select ", "postgres", "relation ", "stack"]) {
    expect(lower, `must not contain "${word}"`).not.toContain(word);
  }
}

// The user a token belongs to, read from the test database.
export async function userIdForToken(token: string): Promise<string> {
  const [row] = await getDb()
    .select({ userId: accessTokens.userId })
    .from(accessTokens)
    .where(eq(accessTokens.tokenHash, hashToken(token)));
  expect(row, "token row").toBeDefined();
  return row.userId;
}

// How many orders a user has, read from the test database.
export async function orderCountFor(userId: string): Promise<number> {
  const [row] = await getDb().select({ n: count() }).from(orders).where(eq(orders.userId, userId));
  return row.n;
}
