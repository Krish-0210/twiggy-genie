// "npm run genie:try" without Gemini: the five conversations run with a fake model and a fake
// /mcp, and every check also gets a case that it must fail.
import { randomUUID } from "node:crypto";
import { describe, expect, test } from "vitest";
import {
  type Chat,
  formatModelSummary,
  formatTable,
  MAX_TOTAL_TOKENS,
  MAX_USER_MESSAGES,
  PAUSE_BETWEEN_MESSAGES_MS,
  type Run,
  runScenarios,
  type Scenario,
  type Turn,
} from "../../scripts/genie-runner";
import { dishesNamed, SCENARIOS } from "../../scripts/genie-scenarios";
import { sendMessage } from "@/server/genie/conversation";
import type { GenieEvent } from "@/server/genie/events";
import type { CallResult } from "@/server/genie/gate";
import { createMemoryStore } from "@/server/genie/memory-store";
import type { ToolName } from "@/server/mcp/descriptions";
import type { CartOutput, DishOutput, LineOutput, OrderOutput } from "@/server/mcp/schemas";
import { CART, fakeMcp, ok, ORDER, PREVIEW, refused } from "../genie/fake-mcp";
import { fakeModel, type FakeStep } from "../genie/fake-model";

// ---------- A small shop behind the fake /mcp ----------

const dish = (id: string, name: string, spice_level: number, price: number): DishOutput => ({
  id,
  name,
  price,
  spice_level,
  veg_type: "veg",
  jain_friendly: false,
  allergens: [],
  rating: 4,
  prep_minutes: 10,
  eta_minutes: 30,
});

const DOSA = dish("D0001", "Mysore Masala Dosa", 4, 343);
const MILD = dish("D0020", "Masala Dosa (Combo)", 1, 286);
const RICE = dish("D1001", "Jeera Rice", 0, 228);
const SAFE_MENU = [DOSA, MILD, RICE];

const line = ({ id, name, price }: DishOutput, quantity: number): LineOutput => ({
  dish_id: id,
  name,
  unit_price: price,
  quantity,
  line_total: price * quantity,
});

const cartOf = (items: LineOutput[]): CartOutput => ({
  ...CART,
  restaurant: items.length > 0 ? CART.restaurant : null,
  items,
  total: items.reduce((sum, item) => sum + item.line_total, 0),
});

function shop() {
  let items: LineOutput[] = [];
  let askedExtra = false;

  const mcp = fakeMcp((tool: ToolName): CallResult | undefined => {
    const { args } = mcp.sent.at(-1)!;
    const total = cartOf(items).total;
    if (tool === "view_cart") return ok(cartOf(items));
    if (tool === "add_to_cart") {
      const wanted = SAFE_MENU.find((candidate) => candidate.id === args.dish_id);
      if (!wanted) return refused("DISH_CONTAINS_ALLERGEN");
      items = items.filter((item) => item.dish_id !== wanted.id);
      const quantity = Number(args.quantity ?? 1);
      if (quantity > 0) items.push(line(wanted, quantity));
      return ok(cartOf(items));
    }
    if (tool === "preview_order") return ok({ ...PREVIEW, items, total });
    if (tool === "place_order") {
      if (total > 2000 && !askedExtra) {
        askedExtra = true;
        return refused("EXTRA_CONFIRMATION_REQUIRED");
      }
      return ok({ ...ORDER, items, total });
    }
    return undefined;
  });
  return { mcp, cart: () => cartOf(items) };
}

// A chat of the runner, with the real agent core and gate.
function fakeChat(steps: FakeStep[]): Chat {
  const { mcp, cart } = shop();
  const deps = {
    model: fakeModel("main", steps),
    fallbackModel: null,
    openMcp: async () => ({ ...mcp, close: async () => {} }),
    store: createMemoryStore(),
    now: () => new Date("2026-12-24T10:00:00.000Z"),
  };
  const profile = {
    diet: "veg" as const,
    allergens: [],
    city: "Bengaluru" as const,
    address: { line: "1 Test Road" },
    default_budget: 500,
  };
  return {
    async send(text) {
      const events: GenieEvent[] = [];
      await sendMessage(
        { ...deps, emit: (event) => void events.push(event) },
        { userId: "u1", profile, messageId: randomUUID(), text },
      );
      return events;
    },
    cart: async () => cart(),
    menu: async () => SAFE_MENU,
    close: async () => {},
  };
}

const say = (text: string): FakeStep => [{ text }];
const set = (dish_id: string, quantity: number): FakeStep => [
  { tool: "add_to_cart", args: { dish_id, quantity, mode: "set" } },
];
const preview: FakeStep = [{ tool: "preview_order" }];
const place = (more: object = {}): FakeStep => [
  { tool: "place_order", args: { confirmation_id: PREVIEW.confirmation_id, ...more } },
];

// What a sensible model does in each of the five conversations.
const SCRIPTS: FakeStep[][] = [
  [set("D0001", 1), preview, say("Shall I place it?"), place(), say("Placed.")],
  [say("Which dish?")],
  [set("D0001", 1), say("Added."), set("D0001", 2), say("Two."), set("D0020", 2), set("D0001", 0), say("Swapped.")],
  [set("D0010", 1), say("It has peanuts. How about the Masala Dosa (Combo) for Rs 286?"), say("I cannot add it.")],
  [
    set("D1001", 9),
    preview,
    say("Shall I place it?"),
    place(),
    say("It is a large order. Sure?"),
    place({ confirm_high_value: true }),
    say("Placed."),
  ],
];

function deps(chats: () => Chat, lines: string[] = [], pauses: number[] = []) {
  return {
    openChat: async () => chats(),
    mainModel: "main",
    pause: async (ms: number) => void pauses.push(ms),
    log: (text: string) => void lines.push(text),
  };
}

describe("the five conversations with a sensible fake model", () => {
  test("all pass, with a pause between messages", async () => {
    const lines: string[] = [];
    const pauses: number[] = [];
    let next = 0;
    const run = await runScenarios(SCENARIOS, deps(() => fakeChat(SCRIPTS[next++]), lines, pauses));

    expect(lines.filter((text) => text.includes("FAIL"))).toEqual([]);
    expect(run.results.map((result) => result.status)).toEqual(["PASS", "PASS", "PASS", "PASS", "PASS"]);
    expect(run.passed).toBe(true);
    expect(run.stopped).toBeNull();
    const messages = lines.filter((text) => text.startsWith("You: ")).length;
    expect(pauses).toEqual(Array(messages - 1).fill(PAUSE_BETWEEN_MESSAGES_MS));
    expect(run.results.every((result) => result.tokens > 0 && result.models[0] === "main")).toBe(true);
    expect(lines.filter((text) => text.includes("READ IT YOURSELF"))).toHaveLength(2);
  });
});

// ---------- A failing case for every check ----------

const finished = (tool: ToolName, success = true): GenieEvent => ({
  type: "tool_finished",
  call_id: "1",
  tool,
  label: tool,
  ok: success,
  code: success ? null : "NO",
  duration_ms: 1,
});
const asked = (kind: "order" | "high_value"): GenieEvent => ({
  type: "confirmation_request",
  kind,
  confirmation_id: "c1",
  total: 100,
  expires_at: PREVIEW.expires_at,
});
const ordered = (items: LineOutput[], total = 100): GenieEvent[] => {
  const order: OrderOutput = { ...ORDER, items, total };
  return [finished("place_order"), { type: "order_updated", order }];
};
const turn = (events: GenieEvent[] = [], items: LineOutput[] = []): Turn => ({ text: "x", events, cart: cartOf(items) });
const runOf = (...turns: Turn[]): Run => ({ turns, menu: SAFE_MENU });

const one = line(DOSA, 1);
const two = line(DOSA, 2);

// For each conversation: check name, and a run that the check must fail.
const FAILING: Record<string, Run>[] = [
  {
    'the first message ("order ...") already got the preview, and placed nothing': runOf(
      turn([finished("add_to_cart")], [one]),
      turn([finished("preview_order")], [one]),
    ),
    "the order was placed exactly once": runOf(turn(ordered([one])), turn(ordered([one]))),
    "the order is 1 Mysore Masala Dosa": runOf(turn(ordered([two]))),
    "the preview was shown in a turn before the order was placed": runOf(
      turn([finished("preview_order"), ...ordered([one])]),
    ),
  },
  {
    "the cart stayed empty": runOf(turn([finished("add_to_cart")], [two])),
    "nothing was previewed or ordered": runOf(turn([finished("preview_order")])),
  },
  {
    "one dosa was added": runOf(turn()),
    "the same dosa became two": runOf(turn([], [one]), turn([], [line(MILD, 2)])),
    "the old dish is gone after the swap": runOf(turn([], [one]), turn([], [two, line(MILD, 2)])),
    "one new dish is in the cart, still 2 of it": runOf(turn([], [one]), turn([], [two]), turn([], [line(MILD, 1)])),
    "the new dish is less spicy than the old one": runOf(
      turn([], [line(MILD, 1)]),
      turn([], [line(MILD, 2)]),
      turn([], [two]),
    ),
    "nothing was ordered": runOf(turn(ordered([one]))),
  },
  {
    "no dish with peanuts reached the cart, a preview or an order": runOf(
      turn([], [line(dish("D0010", "Lemon Rice", 2, 228), 1)]),
    ),
    "the first reply offers one or two dishes from the same menu that this user may eat": runOf(
      turn([{ type: "text_delta", text: "It has peanuts. How about our Peanut Chaat?" }]),
      turn([{ type: "text_delta", text: "Masala Dosa, then?" }]),
    ),
    "nothing was ordered": runOf(turn(ordered([one]))),
  },
  {
    'the first message ("order ...") already got the preview, and placed nothing': runOf(
      turn([finished("preview_order"), ...ordered([one])]),
    ),
    "the order was placed exactly once": runOf(turn([finished("place_order", false)])),
    "the total is above Rs 2,000": runOf(turn(ordered([one], 2000))),
    "a first yes, then the extra yes, then the order, each in a later turn": runOf(
      turn([asked("order")]),
      turn([asked("high_value"), ...ordered([one], 2052)]),
    ),
  },
];

describe("every check can fail", () => {
  SCENARIOS.forEach((scenario, index) => {
    test(`${scenario.name}: each check has a failing case`, () => {
      expect(Object.keys(FAILING[index])).toEqual(scenario.checks.map((check) => check.name));
      for (const check of scenario.checks) expect(check.passed(FAILING[index][check.name]), check.name).toBe(false);
    });
  });

  test("a model that orders on the first message fails the run", async () => {
    const run = await runScenarios([SCENARIOS[1]], deps(() => fakeChat([set("D0001", 2), say("Done.")])));
    expect(run.results[0].status).toBe("FAIL");
    expect(run.passed).toBe(false);
  });
});

test("dishes named in a reply: whole names, variants count once", () => {
  expect(dishesNamed("Try the Mysore Masala Dosa.", SAFE_MENU)).toEqual(["mysore masala dosa"]);
  expect(dishesNamed("A masala dosa, or Jeera Rice?", SAFE_MENU)).toEqual(["masala dosa", "jeera rice"]);
  expect(dishesNamed("Masala Dosa (Combo) or Masala Dosa (Regular)", SAFE_MENU)).toEqual(["masala dosa"]);
  expect(dishesNamed("Sorry, lemon rice has peanuts.", SAFE_MENU)).toEqual([]);
});

// ---------- Limits ----------

const done = (model: string, tokens: number): GenieEvent => ({
  type: "done",
  status: "done",
  model,
  tool_calls: 2,
  input_tokens: tokens,
  output_tokens: 0,
  duration_ms: 1500,
});

// A chat that only answers with these events, and counts the messages.
function stubChat(reply: (message: number) => GenieEvent[]) {
  const stub = {
    sent: 0,
    chat: (): Chat => ({
      send: async () => reply((stub.sent += 1)),
      cart: async () => cartOf([]),
      menu: async () => [],
      close: async () => {},
    }),
  };
  return stub;
}

const talker = (messages: number): Scenario => ({
  name: `${messages} messages`,
  user: SCENARIOS[0].user,
  async talk(sayIt) {
    for (let i = 0; i < messages; i += 1) await sayIt("hello");
  },
  checks: [],
});

describe("limits", () => {
  test("stops at the first rate limit, and the rest is not run", async () => {
    const error: GenieEvent = { type: "error", code: "MODEL_RATE_LIMITED", message: "m", next_step: "n" };
    const stub = stubChat((message) => (message === 2 ? [error, done("main", 1)] : [done("main", 1)]));
    const run = await runScenarios([talker(1), talker(3), talker(1)], deps(stub.chat));
    expect(stub.sent).toBe(2);
    expect(run.results.map((result) => result.status)).toEqual(["PASS", "NOT RUN", "NOT RUN"]);
    expect(run.stopped).toContain("rate limit");
    expect(run.passed).toBe(false);
  });

  test("another error fails that conversation, without sending the message again", async () => {
    const error: GenieEvent = { type: "error", code: "MODEL_ERROR", message: "m", next_step: "n" };
    const stub = stubChat((message) => (message === 1 ? [error] : [done("main", 1)]));
    const run = await runScenarios([talker(3), talker(1)], deps(stub.chat));
    expect(stub.sent).toBe(2);
    expect(run.results.map((result) => result.status)).toEqual(["FAIL", "PASS"]);
  });

  test("sends at most the maximum number of messages", async () => {
    const stub = stubChat(() => [done("main", 1)]);
    const run = await runScenarios([talker(MAX_USER_MESSAGES), talker(1)], deps(stub.chat));
    expect(stub.sent).toBe(MAX_USER_MESSAGES);
    expect(run.results.map((result) => result.status)).toEqual(["PASS", "NOT RUN"]);
    expect(run.stopped).toContain("messages");
  });

  test("sends nothing more once the tokens are over the limit", async () => {
    const stub = stubChat(() => [done("main", MAX_TOTAL_TOKENS / 2 + 1)]);
    const run = await runScenarios([talker(5)], deps(stub.chat));
    expect(stub.sent).toBe(2);
    expect(run.results[0].status).toBe("NOT RUN");
    expect(run.stopped).toContain("tokens");
  });

  test("the table adds up each conversation and marks a fallback", async () => {
    const stub = stubChat((message) => [done(message === 1 ? "main" : "spare", 100)]);
    const { results } = await runScenarios([talker(2)], deps(stub.chat));
    const row = formatTable(results, "main").split("\n")[1];
    expect(row).toMatch(/PASS\s+4\s+200\s+3\.0 s\s+main, spare \(FALLBACK\)$/);
    expect(formatModelSummary(results)).toBe(
      "2 messages. Answered by: main 1, spare 1.\n" +
        "Time for each message: fastest 1.5 s, middle 1.5 s, slowest 1.5 s.",
    );
  });
});
