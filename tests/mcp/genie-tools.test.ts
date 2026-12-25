// Genie's connection and guarded tools against the real /mcp endpoint.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { ToolSet } from "ai";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { GenieEvent } from "@/server/genie/events";
import { EMPTY_GATE, type GateState } from "@/server/genie/gate";
import { openMcp } from "@/server/genie/mcp";
import { createGuardedTools } from "@/server/genie/tools";
import { TOOL_DESCRIPTIONS } from "@/server/mcp/descriptions";
import { baseUrl, logOut, newEvalToken, orderCountFor, userIdForToken } from "./helpers";

afterEach(() => {
  vi.restoreAllMocks();
});

const mcpUrl = () => `${baseUrl()}/mcp`;

// A connection that counts the tools/call requests that really leave.
async function openCounted(token: string) {
  const sent: string[] = [];
  const connection = await openMcp({
    url: mcpUrl(),
    token,
    fetch: async (url, init) => {
      const body = JSON.parse(String(init?.body)) as { method: string; params: { name?: string } };
      if (body.method === "tools/call") sent.push(String(body.params.name));
      return fetch(url, init);
    },
  });
  return { connection, sent };
}

type Dish = { id: string };
type Search = { restaurants: { top_dishes: Dish[] }[] };

function run(tools: ToolSet, name: string, args: unknown = {}): Promise<unknown> {
  return Promise.resolve(tools[name].execute!(args, { toolCallId: `call-${name}`, messages: [], context: {} }));
}

test("loads the 8 tools with the server's own descriptions", async () => {
  const { connection } = await openCounted(await newEvalToken());
  expect(Object.fromEntries(connection.tools.map((tool) => [tool.name, tool.description]))).toEqual(TOOL_DESCRIPTIONS);
  await connection.close();
});

test("one order over two turns, with refusals that send nothing and no token anywhere", async () => {
  const logs = (["log", "warn", "error"] as const).map((name) => vi.spyOn(console, name));
  const token = await newEvalToken();
  const userId = await userIdForToken(token);
  const { connection, sent } = await openCounted(token);
  const events: GenieEvent[] = [];
  const saved: GateState[] = [];
  const results: unknown[] = [];

  const startTurn = (turn: number, userText: string, gate: GateState) =>
    createGuardedTools({
      connection,
      gate,
      turn,
      userText,
      saveGate: async (state) => void saved.push(state),
      emit: (event) => events.push(event),
      now: () => new Date(),
    });

  // Turn 1: search, add, preview. Placing in the same turn sends nothing.
  const first = startTurn(1, "order something", EMPTY_GATE);
  expect((await first.viewCart()).items).toEqual([]);
  const search = (await run(first.tools, "search_restaurants", { limit: 1 })) as Search;
  const dishId = search.restaurants[0].top_dishes[0].id;
  results.push(search, await run(first.tools, "add_to_cart", { dish_id: dishId }));
  results.push(await run(first.tools, "preview_order"));
  const confirmationId = first.gate().preview?.id;
  expect(confirmationId).toBeTruthy();

  const before = sent.length;
  const tooEarly = await run(first.tools, "place_order", { confirmation_id: confirmationId });
  expect(tooEarly).toContain("Error code: CONFIRM_IN_LATER_TURN");
  expect(sent).toHaveLength(before);
  expect(await orderCountFor(userId)).toBe(0);

  // Turn 2: the yes. Two calls at once still place one order.
  const second = startTurn(2, "haan kar do", first.gate());
  const placed = await Promise.all([
    run(second.tools, "place_order", { confirmation_id: confirmationId }),
    run(second.tools, "place_order", { confirmation_id: confirmationId }),
  ]);
  expect(placed[0]).toMatchObject({ status: "PLACED" });
  expect(placed[1]).toContain("Error code: PREVIEW_REQUIRED");
  expect(sent.filter((name) => name === "place_order")).toHaveLength(1);
  expect(await orderCountFor(userId)).toBe(1);

  expect(events.map((event) => event.type).filter((type) => !type.startsWith("tool_"))).toEqual([
    ...["dishes_found", "cart_updated", "order_preview", "order_updated"],
  ]);
  const everything = JSON.stringify([events, saved, results, placed, logs.map((log) => log.mock.calls)]);
  expect(everything).not.toContain(token);
  await connection.close();
});

test("arguments the server refuses come back as the three lines", async () => {
  const { connection } = await openCounted(await newEvalToken());
  const result = await connection.call("add_to_cart", { dish_id: "naan" });
  expect(result).toMatchObject({ kind: "refused", text: expect.stringMatching(/^Error code: VALIDATION_ERROR\n/) });
  await connection.close();
});

describe("connection problems", () => {
  test("a wrong token gives a clear error that does not contain it", async () => {
    const error = (await openMcp({ url: mcpUrl(), token: "wrong-token-value" }).catch((e: unknown) => e)) as Error;
    expect(error).toMatchObject({ code: "UNAUTHORIZED", message: expect.stringContaining("log-in has expired") });
    expect(String(error.stack) + JSON.stringify(error)).not.toContain("wrong-token-value");
  });

  test("a token that ends during the turn is a clear refusal, not an unknown result", async () => {
    const token = await newEvalToken();
    const { connection } = await openCounted(token);
    await logOut(token);
    const result = await connection.call("place_order", { confirmation_id: "x" });
    expect(result).toMatchObject({ kind: "refused", text: expect.stringMatching(/^Error code: UNAUTHORIZED\n/) });
    await connection.close();
  });

  test("a stopped server gives TOOLS_UNAVAILABLE", async () => {
    await expect(openMcp({ url: "http://127.0.0.1:1/mcp", token: "t" })).rejects.toMatchObject({
      code: "TOOLS_UNAVAILABLE",
    });
  });

  test("a redirect is not followed, so the token goes nowhere else", async () => {
    let hits = 0;
    const server = createServer((request, response) => {
      hits += 1;
      if (request.url === "/mcp") response.writeHead(307, { location: "/stolen" });
      response.end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const { port } = server.address() as AddressInfo;
      await expect(openMcp({ url: `http://127.0.0.1:${port}/mcp`, token: "t" })).rejects.toMatchObject({
        code: "TOOLS_UNAVAILABLE",
      });
      expect(hits).toBe(1);
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
