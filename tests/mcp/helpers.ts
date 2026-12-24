// Helpers for the MCP tests. They talk to the real server that global setup started.
import { randomUUID } from "node:crypto";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { count, eq } from "drizzle-orm";
import { expect, inject } from "vitest";
import { getDb } from "@/server/db";
import { accessTokens, orderItems, orderPreviews, orders, restaurants, users } from "@/server/db/schema";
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

// A stack frame, for example "at Parser.parseErrorMessage (node_modules/...)" or
// "at file.js:1:1". Plain English such as "at least 1" or "at most 20" is not a frame.
const STACK_FRAME = /(^|\s)at [^\s()]+ \(|(^|\s)at \S+:\d+:\d+/;

// An error text for a client must never show internals.
export function expectNoLeak(text: string): void {
  const lower = text.toLowerCase();
  for (const word of ["select ", "postgres", "relation ", "stack", "node_modules", "pg-protocol"]) {
    expect(lower, `must not contain "${word}"`).not.toContain(word);
  }
  expect(STACK_FRAME.test(text), `must not contain a stack frame: ${text}`).toBe(false);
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

// ---------- Shared by the acceptance test files (Task 30) ----------

export type Session = { client: Client; userId: string; token: string };

// A fresh eval user (real POST /api/eval/token) and a client in the given era. expectEra runs
// after the calls, so no step can silently switch to another handshake.
export async function withSession(
  era: Era,
  profile: Partial<Profile>,
  fn: (session: Session) => Promise<void>,
): Promise<void> {
  const token = await newEvalToken(profile);
  const userId = await userIdForToken(token);
  const { client, sent } = await connect(token, { era });
  try {
    await fn({ client, userId, token });
    expectEra(client, sent, era);
  } finally {
    await client.close();
  }
}

// A success always has structured content and a non-empty text, and never restaurant free text.
export function expectSuccess(result: ToolCallResult): Record<string, unknown> {
  expect(result.isError, result.text).toBe(false);
  expect(result.structured).toBeDefined();
  expect(result.text.length).toBeGreaterThan(0);
  const everything = JSON.stringify(result.raw);
  expect(everything).not.toContain('"description"');
  expect(everything).not.toContain("favourites in");
  return result.structured as Record<string, unknown>;
}

// The text the server gives when the SDK refuses a tool's arguments: code VALIDATION_ERROR,
// the SDK's own issue text as the message, and the tool's input next step.
export function sdkValidationText(tool: string, issues: string, nextStep?: string): string {
  return expectedErrorText("VALIDATION_ERROR", `Invalid arguments for tool ${tool}: ${issues}`, nextStep);
}

// The place_order input next step, written out in full so that a change to the text is caught.
export const PLACE_ORDER_NEXT_STEP_TEXT =
  "Call preview_order, show the preview to the user and wait for their clear yes, then call place_order with the confirmation_id that preview_order returned. Never guess or reuse a confirmation id.";

// The annotation table of the plan's tool contract, written out here so a change in the server
// code cannot silently change what is tested.
export const TOOL_ANNOTATIONS = {
  search_restaurants: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  get_menu: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  add_to_cart: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  view_cart: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  preview_order: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  place_order: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  track_order: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  cancel_order: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
} as const;

export type DishResult = { id: string; name: string; veg_type: string; allergens: string[]; price: number };
export type CartItemResult = { dish_id: string; quantity: number };

// The cart, read through view_cart.
export async function cartOf(client: Client): Promise<Record<string, unknown>> {
  return expectSuccess(await call(client, "view_cart", {}));
}

// Every page of search_restaurants with these arguments, following next_offset to the end.
export async function searchAllPages(
  client: Client,
  args: Record<string, unknown>,
): Promise<{ pages: Record<string, unknown>[]; results: ToolCallResult[] }> {
  const pages: Record<string, unknown>[] = [];
  const results: ToolCallResult[] = [];
  let offset: number | null = 0;
  while (offset !== null) {
    const result = await call(client, "search_restaurants", { ...args, offset });
    results.push(result);
    const page = expectSuccess(result);
    pages.push(page);
    offset = page.next_offset as number | null;
  }
  return { pages, results };
}

// Every page of get_menu for a restaurant, following next_offset to the end.
export async function menuAllPages(
  client: Client,
  args: Record<string, unknown>,
): Promise<{ dishes: DishResult[]; pages: Record<string, unknown>[]; results: ToolCallResult[] }> {
  const pages: Record<string, unknown>[] = [];
  const results: ToolCallResult[] = [];
  let offset: number | null = 0;
  while (offset !== null) {
    const result = await call(client, "get_menu", { ...args, offset });
    results.push(result);
    const page = expectSuccess(result);
    pages.push(page);
    offset = page.next_offset as number | null;
  }
  return { dishes: pages.flatMap((page) => page.dishes as DishResult[]), pages, results };
}

// Makes a preview expire now, so the expiry test needs no clock change in production code.
export async function expirePreview(confirmationId: string): Promise<void> {
  const rows = await getDb()
    .update(orderPreviews)
    .set({ expiresAt: new Date(Date.now() - 1000) })
    .where(eq(orderPreviews.id, confirmationId))
    .returning({ id: orderPreviews.id });
  expect(rows).toHaveLength(1);
}

// Opens or closes a seeded restaurant. Tests that call this restore the row in finally.
export async function setRestaurantOpen(restaurantId: string, isOpen: boolean): Promise<void> {
  const rows = await getDb()
    .update(restaurants)
    .set({ isOpen })
    .where(eq(restaurants.id, restaurantId))
    .returning({ id: restaurants.id });
  expect(rows).toHaveLength(1);
}

// A user's orders and their item rows, read from the test database.
export async function ordersOf(userId: string) {
  const rows = await getDb().select().from(orders).where(eq(orders.userId, userId));
  const withItems = [];
  for (const row of rows) {
    const items = await getDb().select().from(orderItems).where(eq(orderItems.orderId, row.id));
    withItems.push({ row, items });
  }
  return withItems;
}

// The user's saved profile address, read from the test database.
export async function profileAddressOf(userId: string): Promise<{ line: string; lat: number; lng: number }> {
  const [row] = await getDb().select().from(users).where(eq(users.id, userId));
  expect(row, "user row").toBeDefined();
  return { line: row.addressLine, lat: row.lat, lng: row.lng };
}
