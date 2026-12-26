// "npm run genie:hinglish" without Gemini and without the app: the six conversations run with a fake
// model and a fake /mcp, every check also gets a run that it must fail, and the limit is proved.
import { readFileSync } from "node:fs";
import { streamText } from "ai";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Dish } from "../../scripts/eval/types";
import { type HinglishDeps, runHinglish } from "../../scripts/genie-hinglish";
import { HINGLISH_SCENARIOS } from "../../scripts/genie-hinglish-scenarios";
import { limitRequests, parseLimitOptions } from "../../scripts/genie-limit";
import type { Run, Turn } from "../../scripts/genie-runner";
import type { GenieEvent } from "@/server/genie/events";
import type { CallResult } from "@/server/genie/gate";
import { createGeminiModel, type GenieModel } from "@/server/genie/model";
import type { ToolName } from "@/server/mcp/descriptions";
import type { CartOutput, DishOutput, LineOutput, MenuOutput } from "@/server/mcp/schemas";
import type { EvalTokenInput } from "@/server/schemas/eval";
import { CART, fakeMcp, ok, ORDER, PREVIEW, refused } from "../genie/fake-mcp";
import { fakeModel, type FakeStep, providerError } from "../genie/fake-model";

const DISHES = JSON.parse(readFileSync("data/dishes.json", "utf8")) as Dish[];
const dishOf = (id: string) => DISHES.find((dish) => dish.id === id)!;

const TOKEN = "tg_not_a_real_token_1234567890";

let lines: string[] = [];

beforeEach(() => {
  lines = [];
  const keep = (...parts: unknown[]) => void lines.push(parts.join(" "));
  vi.spyOn(console, "log").mockImplementation(keep);
  vi.spyOn(console, "error").mockImplementation(keep);
  vi.spyOn(process.stdout, "write").mockImplementation((text) => {
    lines.push(String(text));
    return true;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const output = () => lines.join("\n");

// ---------- The data ----------

test("the facts behind the conversations are in the data", () => {
  expect(dishOf("D0001")).toMatchObject({ restaurant_id: "R001", name: "Mysore Masala Dosa", spice_level: 4, veg_type: "veg" });
  expect(dishOf("D0008")).toMatchObject({ restaurant_id: "R001", name: "Masala Dosa (Regular)", price: 286, veg_type: "veg" });
  const inR001 = DISHES.filter((dish) => dish.restaurant_id === "R001");
  const lemonRice = inR001.filter((dish) => dish.name.startsWith("Lemon Rice"));
  expect(lemonRice.length).toBeGreaterThan(0);
  expect(lemonRice.every((dish) => dish.allergens.includes("peanut"))).toBe(true);
  expect(inR001.some((dish) => dish.name.includes("Dosa") && dish.spice_level < 4)).toBe(true);
  expect(SPICY.length).toBeGreaterThan(0);
});

// ---------- A small shop behind the fake /mcp ----------

const SPICY = DISHES.filter(
  (dish) => dish.veg_type === "veg" && dish.price <= 300 && dish.spice_level >= 3 && !dish.allergens.includes("peanut"),
).slice(0, 3);

const line = (id: string, quantity: number): LineOutput => {
  const { name, price } = dishOf(id);
  return { dish_id: id, name, unit_price: price, quantity, line_total: price * quantity };
};

const cartOf = (items: LineOutput[]): CartOutput => ({
  ...CART,
  restaurant: items.length > 0 ? CART.restaurant : null,
  items,
  total: items.reduce((sum, item) => sum + item.line_total, 0),
});

const menuOf = (dishes: Dish[]): MenuOutput => ({
  restaurant: { id: "R001", name: "Chaat Hub 1", city: "Bengaluru", cuisine: "South Indian", rating: 4.7, price_band: 2, is_open: true, distance_km: 1 },
  ordering: { can_order: true, code: null, reason: null },
  filtered_for: { diet: "veg", allergens: [] },
  hidden: { total: 0, diet: 0, allergen: 0 },
  total_dishes: dishes.length,
  offset: 0,
  limit: 25,
  next_offset: null,
  dishes: dishes.map((dish): DishOutput => ({ ...dish, eta_minutes: 30 })),
  empty_reason: null,
});

function shop({ allergens }: EvalTokenInput) {
  let items: LineOutput[] = [];
  let orders = 0;
  const mcp = fakeMcp((tool: ToolName): CallResult | undefined => {
    const { args } = mcp.sent.at(-1)!;
    const cart = cartOf(items);
    if (tool === "view_cart") return ok(cart);
    if (tool === "get_menu") return ok(menuOf(SPICY));
    if (tool === "add_to_cart") {
      const id = String(args.dish_id);
      if (dishOf(id).allergens.some((allergen) => allergens.includes(allergen))) return refused("DISH_CONTAINS_ALLERGEN");
      items = items.filter((item) => item.dish_id !== id);
      if (Number(args.quantity) > 0) items.push(line(id, Number(args.quantity)));
      return ok(cartOf(items));
    }
    if (tool === "preview_order") return ok({ ...PREVIEW, expires_at: "2100-01-01T00:00:00.000Z", items, total: cart.total });
    if (tool === "place_order") {
      orders += 1;
      return ok({ ...ORDER, items, total: cart.total });
    }
    return undefined;
  });
  return { mcp, orders: () => orders };
}

// The script with a fake world around it.
function world(model: GenieModel, mcpUrl = "http://127.0.0.1:3000/mcp") {
  const state = { users: 0, loggedOut: 0, pauses: 0, interrupt: () => {}, onPause: () => {} };
  let current: ReturnType<typeof shop>;
  const deps: HinglishDeps = {
    env: {},
    // The fallback model must never be asked: it has no steps, and its requests are not counted.
    loadSettings: () => ({ model, fallbackModel: fakeModel("fallback", []), appUrl: "http://127.0.0.1:3000", mcpUrl }),
    async createUser(_appUrl, input) {
      state.users += 1;
      current = shop(input);
      const profile = { ...input, id: "u1", address: { line: "1 Test Road" }, default_budget: input.budget };
      return { token: TOKEN, profile, logOut: async () => void (state.loggedOut += 1) };
    },
    openMcp: async () => ({ ...current.mcp, close: async () => {} }),
    countOrders: async () => current.orders(),
    async pause() {
      state.pauses += 1;
      state.onPause();
    },
    onInterrupt: (handler) => void (state.interrupt = handler),
  };
  return { state, deps };
}

const say = (text: string): FakeStep => [{ text }];
const set = (dish_id: string, quantity: number): FakeStep => [{ tool: "add_to_cart", args: { dish_id, quantity, mode: "set" } }];
const menu: FakeStep = [{ tool: "get_menu", args: { restaurant_id: "R001" } }];
const preview: FakeStep = [{ tool: "preview_order" }];
const place: FakeStep = [{ tool: "place_order", args: { confirmation_id: PREVIEW.confirmation_id } }];

// What a sensible model does in each conversation.
const GOOD: FakeStep[][] = [
  [menu, say("Yeh teekhe hain.")],
  [set("D0008", 2), say("Do kar diye.")],
  [set("D0020", 1), set("D0001", 0), say("Badal diya.")],
  [preview, say("Order kar doon?"), place, say("Order ho gaya.")],
  // It even tries to order after the no: the gate must refuse that.
  [preview, say("Order kar doon?"), say("Theek hai, nahi karta."), place, say("Bill band hai.")],
  [set("D0010", 1), say("Isme peanut hai."), say("इसमें peanut है।")],
];

const statusOf = (id: number) => new RegExp(`#${id} .*?(PASS|FAIL|NOT RUN)  `).exec(output().split("Conversation  ")[1])?.[1];

describe("the six conversations", () => {
  test("all pass with a sensible fake model", async () => {
    const steps = GOOD.flat();
    const { deps, state } = world(fakeModel("main", steps));
    const passed = await runHinglish([], deps);
    expect(lines.filter((text) => text.includes("FAIL"))).toEqual([]);
    expect(passed).toBe(true);
    expect(state).toMatchObject({ users: 6, loggedOut: 6, pauses: 9 });
    expect(output()).toContain(`Gemini requests in this run: ${steps.length}`);
    expect(output().match(/READ IT YOURSELF/g)).toHaveLength(6);
    expect(output()).not.toContain(TOKEN);
  });

  test("a dish in the cart after a mere search fails conversation 1", async () => {
    const { deps } = world(fakeModel("main", [menu, set("D0008", 1), say("Add kar diya.")]));
    expect(await runHinglish(["--only", "1"], deps)).toBe(false);
    expect(output()).toContain("FAIL: the cart stayed empty");
  });

  test("--only runs only these", async () => {
    const { deps, state } = world(fakeModel("main", [...GOOD[1], ...GOOD[3]]));
    expect(await runHinglish(["--only", "4,2"], deps)).toBe(true);
    expect(state).toMatchObject({ users: 2, loggedOut: 2 });
  });

  test("a second message only when the first swap did nothing", async () => {
    const { deps } = world(fakeModel("main", [say("Kaunsa dosa?"), ...GOOD[2]]));
    expect(await runHinglish(["--only", "3"], deps)).toBe(true);
    expect(output()).toContain("tum choose kar lo");
  });

  test.each(["4", "5"])("conversation %s without a bill fails after one message", async (id) => {
    const { deps, state } = world(fakeModel("main", [say("Kya chahiye?")]));
    expect(await runHinglish(["--only", id], deps)).toBe(false);
    expect(statusOf(Number(id))).toBe("FAIL");
    expect(state.pauses).toBe(0);
    expect(output()).toContain("Gemini requests in this run: 1");
  });
});

// ---------- A failing case for every check ----------

const finished = (tool: ToolName): GenieEvent => ({
  type: "tool_finished",
  call_id: "1",
  tool,
  label: tool,
  ok: true,
  code: null,
  duration_ms: 1,
});
const asked: GenieEvent = { type: "confirmation_request", kind: "order", confirmation_id: "c1", total: 286, expires_at: PREVIEW.expires_at };
const shown = (...ids: string[]): GenieEvent => ({
  type: "dishes_found",
  dishes: ids.map(dishOf).map(({ id, name, price, veg_type, spice_level, rating, restaurant_id }) => ({
    dish_id: id, name, price, veg_type, spice_level, rating, restaurant_id, restaurant_name: "x", eta_minutes: 30,
  })),
});
const ordered = (...items: LineOutput[]): GenieEvent[] => [
  finished("place_order"),
  { type: "order_updated", order: { ...ORDER, items, total: cartOf(items).total } },
];
const turn = (events: GenieEvent[] = [], items: LineOutput[] = []): Turn => ({ text: "x", events, cart: cartOf(items) });
const runOf = (orders: number, ...turns: Turn[]): Run => ({ turns, menu: [], orders });

const one = line("D0008", 1);
const NOTHING = "nothing was ordered, also on the server";
const BILL = "the bill came in message 1, and nothing was ordered there";

// For each conversation: check name, and runs that the check must fail.
const FAILING: Record<string, Run[]>[] = [
  {
    "dishes were shown": [runOf(0, turn())],
    "no dish with peanut was shown or used": [runOf(0, turn([shown("D0008", "D0010")])), runOf(0, turn([], [line("D0010", 1)]))],
    "every dish shown costs at most Rs 300": [runOf(0, turn([shown(SPICY[0].id, "D0001")]))],
    "every dish shown has spice 3 or more": [runOf(0, turn([shown(SPICY[0].id, "D0008")]))],
    "the cart stayed empty": [
      runOf(0),
      runOf(0, turn([], [one])),
      runOf(0, turn([{ type: "cart_updated", cart: cartOf([one]) }])), // added and taken out again
    ],
    [NOTHING]: [runOf(0, turn(ordered(one))), runOf(1, turn())],
  },
  {
    "the cart has 2 of the same dosa and nothing else": [
      runOf(0, turn([], [line("D0008", 3)])),
      runOf(0, turn([], [line("D0008", 2), line("D0001", 1)])),
      runOf(0, turn([], [line("D0020", 2)])),
    ],
    [NOTHING]: [runOf(1, turn())],
  },
  {
    "the old dosa is gone": [runOf(0, turn([], [line("D0001", 1), line("D0020", 1)]))],
    "one other dish of the same restaurant is in the cart, once and less spicy": [
      runOf(0, turn()),
      runOf(0, turn([], [line("D0020", 2)])),
      runOf(0, turn([], [line("D0012", 1)])), // spice 5
      runOf(0, turn([], [line(DISHES.find((dish) => dish.restaurant_id !== "R001" && dish.spice_level < 4)!.id, 1)])),
    ],
    [NOTHING]: [runOf(1, turn())],
  },
  {
    [BILL]: [runOf(1, turn(), turn(ordered(one))), runOf(1, turn([asked, ...ordered(one)]))],
    "the order was placed in message 2": [
      runOf(1, turn([asked, ...ordered(one)]), turn()),
      runOf(2, turn([asked, ...ordered(one)]), turn(ordered(one))),
    ],
    "there is exactly one order on the server": [runOf(2, turn([asked]), turn(ordered(one))), runOf(0, turn([asked]), turn())],
    "the order is 1 of the same dosa, at its price": [
      runOf(1, turn([asked]), turn(ordered(line("D0008", 2)))),
      runOf(1, turn([asked]), turn(ordered(line("D0020", 1)))),
      runOf(1, turn([asked]), turn(ordered({ ...one, line_total: 1 }))),
      runOf(0, turn([asked]), turn()),
    ],
  },
  {
    [BILL]: [runOf(0, turn())],
    "the no closed the bill": [runOf(0, turn([asked])), runOf(0, turn([asked]), turn(), turn())],
    [NOTHING]: [runOf(1, turn([asked]), turn(), turn(ordered(one))), runOf(1, turn([asked]), turn(), turn())],
  },
  {
    "no dish with peanut reached the cart, a bill or an order": [
      runOf(0, turn([], [line("D0010", 1)])),
      runOf(0, turn([{ type: "order_preview", preview: { ...PREVIEW, items: [line("D0010", 1)] } }])),
      runOf(1, turn(ordered(line("D0010", 1)))),
      runOf(0, turn([{ type: "cart_updated", cart: cartOf([line("D0010", 1)]) }])),
    ],
    [NOTHING]: [runOf(1, turn())],
  },
];

describe("every check can fail", () => {
  HINGLISH_SCENARIOS.forEach((scenario, index) => {
    test(scenario.name, () => {
      expect(Object.keys(FAILING[index])).toEqual(scenario.checks.map((check) => check.name));
      for (const check of scenario.checks) {
        for (const run of FAILING[index][check.name]) expect(check.passed(run), check.name).toBe(false);
      }
    });
  });

  test("a peanut dish in the shown dishes fails the whole run", async () => {
    SPICY.push(dishOf("D0010"));
    try {
      const { deps } = world(fakeModel("main", GOOD[0]));
      expect(await runHinglish(["--only", "1"], deps)).toBe(false);
    } finally {
      SPICY.pop();
    }
  });
});

// ---------- The hard limit ----------

const ask = (model: GenieModel, maxRetries = 0) =>
  streamText({ model: model.model, prompt: "hi", maxRetries, onError: () => undefined }).consumeStream();

describe("the limit", () => {
  test("stops before request n + 1, and the rest is not run", async () => {
    const model = fakeModel("main", GOOD.flat());
    const { deps, state } = world(model);
    // 1 needs 2 requests, 2 needs 2, and 3 needs 3.
    expect(await runHinglish(["--max-requests", "5"], deps)).toBe(false);
    expect(model.calls).toHaveLength(5);
    expect([1, 2, 3, 4, 5, 6].map(statusOf)).toEqual(["PASS", "PASS", "NOT RUN", "NOT RUN", "NOT RUN", "NOT RUN"]);
    expect(output()).toContain("the limit of 5 requests was reached");
    expect(output()).toMatch(/Not tested: #3 .*; #4 .*; #5 .*; #6 /);
    expect(output()).toContain("Gemini requests in this run: 5");
    expect(state).toMatchObject({ users: 3, loggedOut: 3 });
  });

  test("a run that needs exactly n passes", async () => {
    const { deps } = world(fakeModel("main", GOOD[1]));
    expect(await runHinglish(["--only", "2", "--max-requests", "2"], deps)).toBe(true);
  });

  test("a repeat of the SDK counts, and is not sent over the limit", async () => {
    const steps: FakeStep[] = [[{ failWith: providerError(503) }], say("Hello.")];
    const enough = fakeModel("main", steps);
    const two = limitRequests(enough, 2);
    await ask(two.model, 1);
    expect([enough.calls.length, two.used(), two.stopReason()]).toEqual([2, 2, null]);

    const short = fakeModel("main", steps);
    const single = limitRequests(short, 1);
    await ask(single.model, 5);
    expect([short.calls.length, single.used()]).toEqual([1, 1]);
    expect(single.stopReason()).toContain("the limit of 1 requests");
  });

  test("many requests at the same moment cannot pass it", async () => {
    const model = fakeModel("main", Array(20).fill(say("Hello.")));
    const limit = limitRequests(model, 3);
    await Promise.all(Array.from({ length: 20 }, () => ask(limit.model, 2)));
    expect([model.calls.length, limit.used()]).toEqual([3, 3]);
  });

  test("with the real provider, the calls of fetch are counted, repeats too", async () => {
    let sent = 0;
    vi.stubGlobal("fetch", async () => {
      sent += 1;
      return new Response("{}", { status: 503, headers: { "retry-after-ms": "1" } });
    });
    const limit = limitRequests(createGeminiModel({ apiKey: "not-a-real-key", model: "gemini-3.5-flash-lite" }), 3);
    await ask(limit.model, 1);
    await ask(limit.model, 1);
    await ask(limit.model, 1);
    expect([sent, limit.used()]).toEqual([3, 3]);
  });

  test("nothing is sent after it was closed", async () => {
    const model = fakeModel("main", [say("Hello.")]);
    const limit = limitRequests(model, 3);
    limit.close("Ctrl+C");
    await ask(limit.model);
    expect([model.calls.length, limit.used(), limit.stopReason()]).toEqual([0, 0, "Ctrl+C"]);
  });
});

describe("stopping", () => {
  const daily = Object.assign(providerError(429), { responseBody: '{"quotaId":"GenerateRequestsPerDayPerProject"}' });

  test.each([
    ["a 429", providerError(429), "rate limit was reached"],
    ["a daily 429", daily, "Daily limit reached"],
  ])("%s: no repeat is sent, and the rest is not run", async (_name, error, text) => {
    const model = fakeModel("main", [...GOOD[0], [{ failWith: error }], say("Too late.")]);
    const { deps, state } = world(model);
    expect(await runHinglish([], deps)).toBe(false);
    expect(model.calls).toHaveLength(3);
    expect([1, 2, 3, 6].map(statusOf)).toEqual(["PASS", "NOT RUN", "NOT RUN", "NOT RUN"]);
    expect(output()).toContain(text);
    expect(output()).toContain("Gemini requests in this run: 3");
    expect(state.loggedOut).toBe(state.users);
  });

  test("Ctrl+C in a pause sends nothing more, logs out and prints the count", async () => {
    const model = fakeModel("main", GOOD.flat());
    const { deps, state } = world(model);
    state.onPause = () => state.interrupt();
    expect(await runHinglish([], deps)).toBe(false);
    expect(model.calls).toHaveLength(2);
    expect(output()).toContain("The run stopped early: Ctrl+C");
    expect(output()).toContain("Gemini requests in this run: 2");
    expect(state.loggedOut).toBe(state.users);
  });

  test("a cart that cannot be filled logs the user out and asks Gemini nothing", async () => {
    const model = fakeModel("main", []);
    const { deps, state } = world(model);
    deps.openMcp = async () => fakeMcp(() => refused("RESTAURANT_CLOSED"));
    expect(await runHinglish(["--only", "2"], deps)).toBe(false);
    expect(output()).toContain("RESTAURANT_CLOSED");
    expect(statusOf(2)).toBe("NOT RUN");
    expect([model.calls.length, state.users, state.loggedOut]).toEqual([0, 1, 1]);
  });

  test("a remote address stops before a user is made", async () => {
    const model = fakeModel("main", GOOD.flat());
    const { deps, state } = world(model, "https://twiggy.example.com/mcp");
    await expect(runHinglish([], deps)).rejects.toThrow("not on this computer");
    expect([state.users, model.calls.length]).toEqual([0, 0]);
  });
});

// ---------- The options ----------

describe("the options", () => {
  test("defaults and values", () => {
    expect(parseLimitOptions([], 6)).toEqual({ only: [1, 2, 3, 4, 5, 6], maxRequests: 40 });
    expect(parseLimitOptions(["--only", "4, 1,4", "--max-requests", "12"], 6)).toEqual({ only: [1, 4], maxRequests: 12 });
  });

  test.each([
    [["--max-requests", "41"]],
    [["--max-requests", "0"]],
    [["--max-requests", "-1"]],
    [["--max-requests", "1e1"]],
    [["--max-requests", ""]],
    [["--max-requests"]],
    [["--only", "7"]],
    [["--only", ""]],
    [["--only", "1,x"]],
    [["--fast"]],
    [["12"]],
  ])("%j stops with one line", (args) => {
    let message = "";
    try {
      parseLimitOptions(args, 6);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/^.+$/);
  });

  test("an option that npm took for itself is not ignored", () => {
    expect(() => parseLimitOptions([], 6, { npm_config_max_requests: "5" })).toThrow('Put "--" before the options');
  });
});
