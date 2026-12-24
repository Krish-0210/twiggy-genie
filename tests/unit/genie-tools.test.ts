// The guarded tools with a fake connection, and the real MCP client against an in-process MCP
// server. No database, no network and no real model.
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { isStepCount, streamText, type ToolSet } from "ai";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import { afterEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { type GenieEvent, TOOL_LABELS } from "@/server/genie/events";
import { type CallResult, EMPTY_GATE, type GateState } from "@/server/genie/gate";
import { MCP_CALL_TIMEOUT_MS } from "@/server/genie/limits";
import { type McpConnection, openMcp } from "@/server/genie/mcp";
import { createGuardedTools, type GuardedToolsOptions } from "@/server/genie/tools";
import type { ToolName } from "@/server/mcp/descriptions";
import { formatToolErrorText } from "@/server/mcp/results";
import type { CartOutput, OrderOutput, PreviewOutput } from "@/server/mcp/schemas";

const TOKEN = "secret-token-value-123";
const TOOL_NAMES = Object.keys(TOOL_LABELS) as ToolName[];

const line = { dish_id: "D0001", name: "Dal", unit_price: 100, quantity: 1, line_total: 100 };

const CART: CartOutput = {
  restaurant: { id: "R001", name: "Test Kitchen", city: "Bengaluru", is_open: true },
  items: [line],
  item_count: 1,
  total: 100,
  eta_minutes: 30,
  default_budget: 500,
  over_budget: false,
  budget_message: null,
};

const PREVIEW: PreviewOutput = {
  confirmation_id: "c1",
  expires_at: "2026-12-24T10:10:00.000Z",
  expires_in_seconds: 600,
  restaurant: { id: "R001", name: "Test Kitchen" },
  items: [line],
  total: 100,
  delivery_address: { line: "1 Test Road", lat: 12.9, lng: 77.6 },
  eta_minutes: 30,
  warnings: [],
  requires_extra_confirmation: false,
  default_budget: 500,
  over_budget: false,
  budget_message: null,
};

const ORDER: OrderOutput = {
  order_id: "o1",
  status: "PLACED",
  can_cancel: true,
  restaurant: { id: "R001", name: "Test Kitchen" },
  items: [line],
  total: 100,
  delivery_address: { line: "1 Test Road", lat: 12.9, lng: 77.6 },
  eta_minutes: 30,
  placed_at: "2026-12-24T10:00:00.000Z",
  delivered_by: "2026-12-24T10:30:00.000Z",
  cancelled_at: null,
  timeline: [],
};

const PREVIEWED: GateState = { preview: { id: "c1", turn: 1, highValueAskedTurn: null, details: PREVIEW }, uncertain: null };

const ok = (data: unknown): CallResult => ({ kind: "ok", data });
const unknown: CallResult = { kind: "unknown" };

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// The guarded tools in turn 2 after a "yes", with a connection that answers from `answer`.
function setup(
  answer: (tool: ToolName) => CallResult | Promise<CallResult>,
  overrides: Partial<GuardedToolsOptions> = {},
) {
  const log: string[] = []; // the order of saves and sends
  const sent: ToolName[] = [];
  const events: GenieEvent[] = [];
  const saved: GateState[] = [];
  const connection: McpConnection = {
    tools: TOOL_NAMES.map((name) => ({ name, description: name, inputSchema: { type: "object" } })),
    async call(tool) {
      sent.push(tool);
      log.push(`send ${tool}`);
      const result = await answer(tool);
      log.push(`answer ${tool}`);
      return result;
    },
    close: async () => undefined,
  };
  const guarded = createGuardedTools({
    connection,
    gate: PREVIEWED,
    turn: 2,
    userText: "yes",
    saveGate: async (state) => {
      log.push("save");
      saved.push(state);
    },
    emit: (event) => {
      log.push(event.type);
      events.push(event);
    },
    now: () => new Date("2026-12-24T10:00:00.000Z"),
    ...overrides,
  });
  return { guarded, log, sent, events, saved };
}

let callNumber = 0;

// Runs a tool the way the SDK does.
async function run(tools: ToolSet, name: string, args: unknown = {}): Promise<unknown> {
  callNumber += 1;
  return tools[name].execute!(args, { toolCallId: `call-${callNumber}`, messages: [], context: {} });
}

const place = { confirmation_id: "c1" };

describe("the one path to /mcp", () => {
  test("saves before and after the call, then emits the events", async () => {
    const { guarded, log, saved, events } = setup(() => ok(ORDER));
    expect(await run(guarded.tools, "place_order", place)).toEqual(ORDER);

    expect(log).toEqual([
      ...["tool_started", "save", "send place_order", "answer place_order", "save"],
      ...["tool_finished", "order_updated"],
    ]);
    expect(saved.map((state) => state.uncertain)).toEqual(["order", null]);
    expect(events[1]).toMatchObject({ tool: "place_order", label: "Placing the order", ok: true, code: null });
    expect(guarded.gate()).toEqual({ preview: null, uncertain: null });
  });

  test("a place_order with no answer is sent once, and the next change gets CHECK_FIRST", async () => {
    const { guarded, sent, events } = setup((tool) => (tool === "place_order" ? unknown : ok(ORDER)));

    const text = await run(guarded.tools, "place_order", place);
    expect(text).toMatch(/^Error code: UNKNOWN_RESULT\nMessage: .+\nNext step: Do not repeat it\. Call track_order/);
    expect(guarded.gate()).toEqual({ preview: null, uncertain: "order" });

    for (const tool of ["place_order", "add_to_cart", "preview_order", "cancel_order"]) {
      expect(await run(guarded.tools, tool, place)).toContain("Error code: CHECK_FIRST");
    }
    expect(sent).toEqual(["place_order"]);

    // Looking at the order makes changes possible again.
    await run(guarded.tools, "track_order");
    expect(guarded.gate().uncertain).toBeNull();
    const codes = events.flatMap((event) => (event.type === "tool_finished" ? [event.code] : []));
    expect(codes).toEqual(["UNKNOWN_RESULT", "CHECK_FIRST", "CHECK_FIRST", "CHECK_FIRST", "CHECK_FIRST", null]);
  });

  test("a refusal by the gate is never sent and never saved", async () => {
    const { guarded, sent, saved, events } = setup(() => ok(ORDER), { userText: "what's the ETA?" });
    expect(await run(guarded.tools, "place_order", place)).toContain("Error code: USER_YES_REQUIRED");
    expect(sent).toEqual([]);
    expect(saved).toEqual([]);
    expect(events.map((event) => event.type)).toEqual(["tool_started", "tool_finished"]);
  });

  test("a refusal by the server gives the model its three lines", async () => {
    const text = formatToolErrorText("DISH_BREAKS_DIET", "No.", "Choose another.");
    const { guarded, events } = setup(() => ({ kind: "refused", text }));
    expect(await run(guarded.tools, "add_to_cart", { dish_id: "D0001" })).toBe(text);
    expect(events).toHaveLength(2);
    expect(events[1]).toMatchObject({ ok: false, code: "DISH_BREAKS_DIET" });
    expect(guarded.gate().uncertain).toBeNull();
  });

  test.each([null, "text", 5, [], undefined])("arguments that are not an object are refused: %j", async (args) => {
    const { guarded, sent } = setup(() => ok(CART));
    callNumber += 1;
    const options = { toolCallId: `call-${callNumber}`, messages: [], context: {} };
    expect(await guarded.tools.add_to_cart.execute!(args, options)).toContain("Error code: VALIDATION_ERROR");
    expect(sent).toEqual([]);
  });
});

describe("one call at a time", () => {
  test("two place_order calls started together place one order", async () => {
    const { guarded, sent, log } = setup(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      return ok(ORDER);
    });
    const [first, second] = await Promise.all([
      run(guarded.tools, "place_order", place),
      run(guarded.tools, "place_order", place),
    ]);
    expect(first).toEqual(ORDER);
    expect(second).toContain("Error code: PREVIEW_REQUIRED");
    expect(sent).toEqual(["place_order"]);
    // The second call starts only after the first is saved and reported.
    expect(log.lastIndexOf("tool_started")).toBeGreaterThan(log.indexOf("order_updated"));
  });

  test("stop waits for the running call and does not start the queued one", async () => {
    let answer!: (result: CallResult) => void;
    const { guarded, sent, saved } = setup(() => new Promise<CallResult>((resolve) => (answer = resolve)));
    const running = run(guarded.tools, "place_order", place);
    const queued = run(guarded.tools, "track_order").catch(() => "not started");
    await vi.waitFor(() => expect(sent).toEqual(["place_order"]));

    let stopped = false;
    const stop = guarded.stop().then(() => (stopped = true));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(stopped).toBe(false);

    answer(ok(ORDER));
    await stop;
    expect(saved.at(-1)).toEqual({ preview: null, uncertain: null });
    expect(await running).toEqual(ORDER);
    expect(await queued).toBe("not started");
    expect(sent).toEqual(["place_order"]);
  });
});

describe("saving fails", () => {
  // Fails on save number `failAt`, counted from 1.
  function failingSave(failAt: number) {
    const saved: GateState[] = [];
    let count = 0;
    const saveGate = async (state: GateState) => {
      count += 1;
      if (count === failAt) throw new Error(`database down ${TOKEN}`);
      saved.push(state);
    };
    return { saved, saveGate };
  }

  test("before the call: nothing is sent, and nothing more in this turn", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { saved, saveGate } = failingSave(1);
    const { guarded, sent } = setup(() => ok(ORDER), { saveGate });

    await expect(run(guarded.tools, "place_order", place)).rejects.toMatchObject({ code: "TOOLS_UNAVAILABLE" });
    await expect(run(guarded.tools, "place_order", place)).rejects.toMatchObject({ code: "TOOLS_UNAVAILABLE" });
    expect(sent).toEqual([]);
    expect(saved).toEqual([]);
    expect(guarded.gate()).toBe(PREVIEWED);
    expect(guarded.failure()).toMatchObject({ code: "TOOLS_UNAVAILABLE" });
    expect(JSON.stringify(log.mock.calls)).not.toContain(TOKEN);
  });

  test("after the call: the saved state says uncertain, and nothing is sent again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { saved, saveGate } = failingSave(2);
    const { guarded, sent, events } = setup(() => ok(ORDER), { saveGate });

    await expect(run(guarded.tools, "place_order", place)).rejects.toMatchObject({ code: "TOOLS_UNAVAILABLE" });
    await expect(run(guarded.tools, "track_order")).rejects.toMatchObject({ code: "TOOLS_UNAVAILABLE" });
    expect(sent).toEqual(["place_order"]);
    expect(saved.at(-1)?.uncertain).toBe("order");
    expect(guarded.gate().uncertain).toBe("order");
    expect(guarded.failure()).not.toBeNull();
    expect(events.at(-1)).toMatchObject({ type: "tool_finished", ok: false, code: "TOOLS_UNAVAILABLE" });
  });
});

describe("events", () => {
  test.each([
    ["add_to_cart", CART, "cart_updated"],
    ["view_cart", CART, "cart_updated"],
    ["preview_order", PREVIEW, "order_preview"],
    ["place_order", ORDER, "order_updated"],
    ["track_order", ORDER, "order_updated"],
    ["cancel_order", ORDER, "order_updated"],
  ] as const)("%s sends its structured result", async (tool, data, type) => {
    const { guarded, events } = setup(() => ok(data));
    await run(guarded.tools, tool, place);
    expect(events.map((event) => event.type)).toEqual(["tool_started", "tool_finished", type]);
    expect(Object.values(events[2])).toContainEqual(data);
  });

  test("data that does not fit the schema gives no cart event", async () => {
    const { guarded, events } = setup(() => ok({ items: "none" }));
    await run(guarded.tools, "view_cart");
    expect(events.map((event) => event.type)).toEqual(["tool_started", "tool_finished"]);
  });

  test("an emit that throws does not break the call", async () => {
    const { guarded, saved } = setup(() => ok(ORDER), {
      emit: () => {
        throw new Error("stream closed");
      },
    });
    expect(await run(guarded.tools, "place_order", place)).toEqual(ORDER);
    expect(saved.at(-1)?.uncertain).toBeNull();
  });
});

describe("viewCart for the core", () => {
  test("returns the cart, clears uncertain and sends no events", async () => {
    const { guarded, events, saved } = setup(() => ok(CART), { gate: { preview: null, uncertain: "cart" } });
    expect(await guarded.viewCart()).toEqual(CART);
    expect(saved).toEqual([EMPTY_GATE]);
    expect(events).toEqual([]);
  });

  test("throws TOOLS_UNAVAILABLE without an answer, and UNAUTHORIZED for an old token", async () => {
    await expect(setup(() => unknown).guarded.viewCart()).rejects.toMatchObject({ code: "TOOLS_UNAVAILABLE" });
    const refused: CallResult = { kind: "refused", text: formatToolErrorText("UNAUTHORIZED", "No.", "Log in.") };
    await expect(setup(() => refused).guarded.viewCart()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
});

// ---------- Through the real AI SDK ----------

type StreamResult = Awaited<ReturnType<MockLanguageModelV4["doStream"]>>;
type StreamPart = StreamResult["stream"] extends ReadableStream<infer Part> ? Part : never;

function modelStep(parts: StreamPart[], reason: "stop" | "tool-calls"): StreamResult {
  const usage = {
    inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 1, text: 1, reasoning: 0 },
  };
  const finish: StreamPart = { type: "finish", usage, finishReason: { unified: reason, raw: undefined } };
  return { stream: simulateReadableStream({ chunks: [...parts, finish] }) };
}

test("the SDK runs parallel calls one by one, and bad calls by the model do not end the turn", async () => {
  const { guarded, sent } = setup((tool) => ok(tool === "view_cart" ? CART : ORDER));
  const toolCall = (id: string, toolName: string, input: string): StreamPart => ({
    type: "tool-call",
    toolCallId: id,
    toolName,
    input,
  });
  const model = new MockLanguageModelV4({
    doStream: [
      modelStep(
        [
          toolCall("a", "place_order", '{"confirmation_id":"c1"}'),
          toolCall("b", "place_order", '{"confirmation_id":"c1"}'),
          toolCall("c", "delete_everything", "{}"),
          toolCall("d", "add_to_cart", "{not json"),
          toolCall("e", "add_to_cart", '"text"'),
        ],
        "tool-calls",
      ),
      modelStep(
        [
          { type: "text-start", id: "t" },
          { type: "text-delta", id: "t", delta: "Done." },
          { type: "text-end", id: "t" },
        ],
        "stop",
      ),
    ],
  });
  const result = streamText({ model, prompt: "yes", tools: guarded.tools, stopWhen: isStepCount(3) });
  expect(await result.text).toBe("Done.");
  expect(sent).toEqual(["place_order"]);
});

// ---------- The real MCP client against an in-process server ----------

type FetchArgs = { url: string; init: RequestInit; method: string };

// An MCP server with the 8 tool names plus one Genie does not know. `intercept` can answer a
// request itself. Every request is recorded.
function fakeServer(options: { intercept?: (request: FetchArgs) => Response | Promise<Response> | undefined } = {}) {
  const handler = createMcpHandler(
    () => {
      const server = new McpServer({ name: "fake", version: "1.0.0" });
      for (const name of [...TOOL_NAMES, "delete_everything"]) {
        server.registerTool(
          name,
          { description: `About ${name}`, inputSchema: z.object({}).loose(), outputSchema: z.object({ n: z.number() }) },
          async () => ({ content: [{ type: "text", text: "ok" }], structuredContent: { n: 1 } }),
        );
      }
      return server;
    },
    { responseMode: "json" },
  );
  const requests: FetchArgs[] = [];
  const fakeFetch: typeof fetch = async (input, init = {}) => {
    const body = JSON.parse(String(init.body)) as { method: string };
    const request = { url: String(input), init, method: body.method };
    requests.push(request);
    return (await options.intercept?.(request)) ?? handler.fetch(new Request(request.url, init));
  };
  const calls = () => requests.filter((request) => request.method === "tools/call").length;
  return { requests, calls, open: () => openMcp({ url: "http://127.0.0.1:1/mcp", token: TOKEN, fetch: fakeFetch }) };
}

// A JSON-RPC answer to the given request.
function answer(request: FetchArgs, body: object, status = 200): Response {
  const { id } = JSON.parse(String(request.init.body)) as { id: number };
  return Response.json({ jsonrpc: "2.0", id, ...body }, { status });
}

describe("openMcp", () => {
  test("loads only the 8 known tools, with the server's descriptions and schemas", async () => {
    const server = fakeServer();
    const connection = await server.open();
    expect(connection.tools.map((tool) => tool.name)).toEqual(TOOL_NAMES);
    expect(connection.tools[0].description).toBe("About search_restaurants");
    expect(connection.tools[0].inputSchema.type).toBe("object");
    expect(await connection.call("view_cart", {})).toEqual({ kind: "ok", data: { n: 1 } });
    await connection.close();
  });

  test("sends the token only in the Authorization header, and refuses redirects", async () => {
    const server = fakeServer();
    const connection = await server.open();
    await connection.call("view_cart", {});
    for (const { url, init } of server.requests) {
      const headers = new Headers(init.headers);
      expect(headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
      headers.delete("authorization");
      expect(url + String(init.body) + JSON.stringify([...headers])).not.toContain(TOKEN);
      expect(init.redirect).toBe("error");
    }
  });

  test.each<[string, (request: FetchArgs) => Response | Promise<Response>]>([
    ["a broken connection", () => Promise.reject(new TypeError("fetch failed"))],
    ["a 500", () => new Response("no", { status: 500 })],
    ["a protocol error", (request) => answer(request, { error: { code: -32603, message: "Internal error" } })],
    ["a header mismatch", (request) => answer(request, { error: { code: -32020, message: "Mismatch" } }, 400)],
    [
      "a request for more input",
      (request) => answer(request, { result: { resultType: "input_required", inputRequests: {}, requestState: "s" } }),
    ],
    [
      "a result that does not fit the output schema",
      (request) => answer(request, { result: { resultType: "complete", content: [], structuredContent: { n: "x" } } }),
    ],
    [
      "a success without structured data",
      (request) => answer(request, { result: { resultType: "complete", content: [] } }),
    ],
    [
      "an error text without a code",
      (request) =>
        answer(request, { result: { resultType: "complete", isError: true, content: [{ type: "text", text: "Oops" }] } }),
    ],
  ])("%s is unknown, and the call is sent once", async (_name, respond) => {
    const server = fakeServer({
      intercept: (request) => (request.method === "tools/call" ? respond(request) : undefined),
    });
    const connection = await server.open();
    expect(await connection.call("place_order", {})).toEqual({ kind: "unknown" });
    expect(server.calls()).toBe(1);
  });

  test("a call without an answer is unknown after 10 seconds, and is sent once", async () => {
    const server = fakeServer({
      intercept: (request) => (request.method === "tools/call" ? new Promise<Response>(() => undefined) : undefined),
    });
    const connection = await server.open();
    vi.useFakeTimers();
    const result = connection.call("place_order", {});
    await vi.advanceTimersByTimeAsync(MCP_CALL_TIMEOUT_MS);
    expect(await result).toEqual({ kind: "unknown" });
    expect(server.calls()).toBe(1);
  });

  test("a 401 during the turn is a known refusal, sent once", async () => {
    const server = fakeServer({
      intercept: (request) => (request.method === "tools/call" ? new Response("no", { status: 401 }) : undefined),
    });
    const connection = await server.open();
    const result = await connection.call("place_order", {});
    expect(result).toMatchObject({ kind: "refused", text: expect.stringMatching(/^Error code: UNAUTHORIZED\n/) });
    expect(server.calls()).toBe(1);
  });

  test("a failed connection is a friendly error without the raw one", async () => {
    const down = fakeServer({ intercept: () => Promise.reject(new TypeError(`fetch failed ${TOKEN}`)) });
    const error = await down.open().catch((reason: unknown) => reason);
    expect(error).toMatchObject({ code: "TOOLS_UNAVAILABLE" });
    expect(String((error as Error).stack) + JSON.stringify(error)).not.toContain(TOKEN);

    const refused = fakeServer({ intercept: () => new Response("no", { status: 401 }) });
    await expect(refused.open()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
});
