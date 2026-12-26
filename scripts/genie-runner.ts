// Runs scripted conversations with Genie, judges them from the events and the cart, and builds the
// result table. It has no network and no model of its own: the caller passes in how to chat, so
// the unit tests can run it with a fake model and a fake /mcp.
import type { GenieEvent } from "@/server/genie/events";
import type { CartOutput, DishOutput } from "@/server/mcp/schemas";
import type { EvalTokenInput } from "@/server/schemas/eval";

// ---------- Limits, so a run stays cheap ----------

export const MAX_USER_MESSAGES = 25; // in the whole run
export const MAX_TOTAL_TOKENS = 400_000; // input and output together

// One message is several model calls, and a free Gemini tier allows only a few calls a minute.
// This pause keeps the run slow enough for that. It can be made shorter on a paid tier.
export const PAUSE_BETWEEN_MESSAGES_MS = 15_000;

// ---------- Types ----------

export type Turn = { text: string; events: GenieEvent[]; cart: CartOutput }; // cart: after the turn

// What the checks look at. menu has the dishes this user may eat, of every restaurant that was
// in the cart and of the scenario's own restaurant. orders: how many orders the user has on the
// server at the end, null or missing when the chat cannot count them.
export type Run = { turns: Turn[]; menu: DishOutput[]; orders?: number | null };

// What a conversation can react to. It never reads the words of a reply.
export type State = { cart: CartOutput; waitingForYes: boolean; placed: boolean };

export type Say = (text: string) => Promise<State>;

export type Check = { name: string; passed: (run: Run) => boolean };

export type Scenario = {
  name: string;
  user: EvalTokenInput; // a fresh test user is made with this
  cart?: { dish_id: string; quantity: number }[]; // openChat puts this in the cart before the first message
  restaurantId?: string; // read this menu for the checks, also when nothing gets into the cart
  talk: (say: Say) => Promise<void>;
  checks: Check[];
  readReply?: string; // set when a person has to read the reply too
};

// One chat of one fresh user.
export type Chat = {
  send(text: string): Promise<GenieEvent[]>;
  cart(): Promise<CartOutput>;
  menu(restaurantId: string): Promise<DishOutput[]>;
  orders?(): Promise<number>; // on the server
  close(): Promise<void>;
};

export type RunnerDeps = {
  openChat: (user: EvalTokenInput, scenario: Scenario) => Promise<Chat>;
  mainModel: string;
  pause: (ms: number) => Promise<void>;
  log: (line: string) => void;
};

export type Result = {
  name: string;
  status: "PASS" | "FAIL" | "NOT RUN";
  toolCalls: number;
  tokens: number;
  durationMs: number;
  models: string[];
  turns: { model: string | null; durationMs: number }[]; // one for each message
};

// ---------- Reading events ----------

export function succeeded(events: GenieEvent[], tool: string): boolean {
  return events.some((event) => event.type === "tool_finished" && event.tool === tool && event.ok);
}

// ---------- Running ----------

class Stop extends Error {} // ends the whole run
class TurnFailed extends Error {} // ends one conversation

export async function runScenarios(scenarios: Scenario[], deps: RunnerDeps) {
  let messages = 0;
  let tokens = 0;
  let stopped: string | null = null;
  const results: Result[] = [];

  // Sends one message, once. A message is never sent again.
  async function send(chat: Chat, text: string, result: Result): Promise<GenieEvent[]> {
    if (messages >= MAX_USER_MESSAGES) throw new Stop(`the limit of ${MAX_USER_MESSAGES} messages was reached`);
    if (tokens > MAX_TOTAL_TOKENS) throw new Stop(`more than ${MAX_TOTAL_TOKENS} tokens were used`);
    if (messages > 0) await deps.pause(PAUSE_BETWEEN_MESSAGES_MS);
    messages += 1;
    deps.log(`You: ${text}`);

    const events = await chat.send(text);
    for (const event of events) {
      if (event.type !== "done") continue;
      tokens += event.input_tokens + event.output_tokens;
      result.tokens += event.input_tokens + event.output_tokens;
      result.toolCalls += event.tool_calls;
      result.durationMs += event.duration_ms;
      result.turns.push({ model: event.model, durationMs: event.duration_ms });
      if (event.model !== null && !result.models.includes(event.model)) result.models.push(event.model);
    }

    const error = events.find((event) => event.type === "error");
    if (error?.code === "MODEL_RATE_LIMITED") {
      throw new Stop("Gemini's rate limit was reached. Wait a while (the free tier also has a daily limit), then run again");
    }
    if (error) throw new TurnFailed(error.code);
    return events;
  }

  async function converse(scenario: Scenario, result: Result): Promise<void> {
    const chat = await deps.openChat(scenario.user, scenario);
    try {
      const turns: Turn[] = [];
      let waitingForYes = false;
      let placed = false;

      await scenario.talk(async (text) => {
        const events = await send(chat, text, result);
        const cart = await chat.cart();
        turns.push({ text, events, cart });

        if (succeeded(events, "place_order")) placed = true;
        if (events.some((event) => event.type === "confirmation_request")) waitingForYes = true;
        else if (succeeded(events, "add_to_cart") || succeeded(events, "place_order")) waitingForYes = false;
        return { cart, waitingForYes, placed };
      });

      const restaurants = new Set(turns.flatMap((turn) => (turn.cart.restaurant ? [turn.cart.restaurant.id] : [])));
      if (scenario.restaurantId) restaurants.add(scenario.restaurantId);
      const menu: DishOutput[] = [];
      for (const id of restaurants) menu.push(...(await chat.menu(id)));
      const orders = chat.orders ? await chat.orders() : null;

      result.status = "PASS";
      for (const check of scenario.checks) {
        const passed = check.passed({ turns, menu, orders });
        if (!passed) result.status = "FAIL";
        deps.log(`  ${passed ? "PASS" : "FAIL"}: ${check.name}`);
      }
      if (scenario.readReply) deps.log(`  READ IT YOURSELF: ${scenario.readReply}`);
    } finally {
      await chat.close();
    }
  }

  for (const scenario of scenarios) {
    const result: Result = {
      name: scenario.name,
      status: "NOT RUN",
      toolCalls: 0,
      tokens: 0,
      durationMs: 0,
      models: [],
      turns: [],
    };
    results.push(result);
    if (stopped !== null) continue;

    deps.log(`\n=== ${results.length}. ${scenario.name} ===`);
    try {
      await converse(scenario, result);
    } catch (error) {
      if (error instanceof TurnFailed) {
        result.status = "FAIL";
        deps.log(`  FAIL: a turn ended with the error ${error.message}. The message is not sent again.`);
      } else {
        // A limit, or something broke that would break the next conversations too.
        stopped = error instanceof Error ? error.message : "unknown error";
        deps.log(`\nSTOPPED: ${stopped}.`);
      }
    }
  }

  return { results, stopped, passed: results.every((result) => result.status === "PASS") };
}

// ---------- The table ----------

export function formatTable(results: Result[], mainModel: string): string {
  const rows = [
    ["Conversation", "Result", "Tool calls", "Tokens", "Time", "Model(s) that answered"],
    ...results.map((result, index) => [
      `${index + 1}. ${result.name}`,
      result.status,
      String(result.toolCalls),
      String(result.tokens),
      `${(result.durationMs / 1000).toFixed(1)} s`,
      result.models.map((model) => (model === mainModel ? model : `${model} (FALLBACK)`)).join(", ") || "none",
    ]),
  ];
  const widths = rows[0].map((_, column) => Math.max(...rows.map((row) => row[column].length)));
  return rows.map((row) => row.map((cell, column) => cell.padEnd(widths[column])).join("  ").trimEnd()).join("\n");
}

// Which model answered how many messages, and how long a message took.
export function formatModelSummary(results: Result[]): string {
  const turns = results.flatMap((result) => result.turns);
  if (turns.length === 0) return "No message was answered.";
  const answered = new Map<string, number>();
  for (const { model } of turns) answered.set(model ?? "no model", (answered.get(model ?? "no model") ?? 0) + 1);
  const seconds = turns.map((turn) => turn.durationMs / 1000).sort((a, b) => a - b);
  const middle = seconds[Math.floor((seconds.length - 1) / 2)];
  return [
    `${turns.length} messages. Answered by: ${[...answered].map(([model, count]) => `${model} ${count}`).join(", ")}.`,
    `Time for each message: fastest ${seconds[0].toFixed(1)} s, middle ${middle.toFixed(1)} s, slowest ${seconds.at(-1)!.toFixed(1)} s.`,
  ].join("\n");
}
