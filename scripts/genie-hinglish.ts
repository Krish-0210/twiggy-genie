// Six short Hinglish conversations with real Gemini, each with a fresh test user. The app must be
// running on this computer (npm start), because this places an order. It uses your Gemini quota, but
// never more than --max-requests. Run with: npm run genie:hinglish
//   -- --only 1,4            only these conversations
//   -- --max-requests <n>    1 to 40 (default 40), the repeats of the SDK included
import { randomUUID } from "node:crypto";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { AppError } from "@/server/errors";
import { sendMessage } from "@/server/genie/conversation";
import type { GenieEvent } from "@/server/genie/events";
import { errorCodeOf } from "@/server/genie/gate";
import { type McpConnection, type McpOptions, openMcp } from "@/server/genie/mcp";
import { createMemoryStore } from "@/server/genie/memory-store";
import type { ToolName } from "@/server/mcp/descriptions";
import { cartOutputSchema, menuOutputSchema } from "@/server/mcp/schemas";
import type { EvalTokenInput } from "@/server/schemas/eval";
import { isLocal } from "./eval/options";
import { HINGLISH_SCENARIOS } from "./genie-hinglish-scenarios";
import { limitRequests, parseLimitOptions } from "./genie-limit";
import { type Chat, formatModelSummary, formatTable, runScenarios, type Scenario } from "./genie-runner";
import { createPrinter, createTestUser, genieDeps, loadSettings, ScriptError, type Settings, type TestUser } from "./genie-shared";

// Everything outside this file, so the tests can run it without Gemini and without the app.
export type HinglishDeps = {
  env: Record<string, string | undefined>;
  loadSettings: () => Settings;
  createUser: (appUrl: string, input: EvalTokenInput) => Promise<TestUser>;
  openMcp: (options: McpOptions) => Promise<McpConnection>;
  countOrders: (appUrl: string, token: string) => Promise<number>;
  pause: (ms: number, signal: AbortSignal) => Promise<unknown>;
  onInterrupt: (handler: () => void) => void; // Ctrl+C
};

const ordersSchema = z.object({ orders: z.array(z.unknown()) });

async function countOrders(appUrl: string, token: string): Promise<number> {
  const response = await fetch(`${appUrl}/api/orders`, {
    headers: { Authorization: `Bearer ${token}` },
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new ScriptError(`The app answered ${response.status} when the script counted the orders`);
  return ordersSchema.parse(await response.json()).orders.length;
}

function readSettings(load: () => Settings): Settings {
  try {
    return load();
  } catch (error) {
    // The text of a bad setting has the name of the variable, never its value.
    throw error instanceof AppError ? error : new ScriptError((error as Error).message);
  }
}

// True when every chosen conversation passed.
export async function runHinglish(args: string[], deps: HinglishDeps): Promise<boolean> {
  const { only, maxRequests } = parseLimitOptions(args, HINGLISH_SCENARIOS.length, deps.env);
  const loaded = readSettings(deps.loadSettings);
  if (!isLocal(loaded.mcpUrl)) {
    throw new ScriptError("GENIE_MCP_URL is not on this computer. This script places an order, so it runs only on the local app.");
  }

  const limit = limitRequests(loaded.model, maxRequests);
  // No fallback model: its requests would use the quota without being counted.
  const settings: Settings = { ...loaded, model: limit.model, fallbackModel: null };
  const printCount = () => console.log(`Gemini requests in this run: ${limit.used()}`);

  // Ctrl+C sends nothing more, and ends the run after the request that is running. A second one does
  // not wait for it.
  const interrupt = new AbortController();
  let currentUser: Promise<TestUser> | null = null;
  deps.onInterrupt(() => {
    if (!interrupt.signal.aborted) {
      limit.close("Ctrl+C");
      interrupt.abort();
      console.log("\nStopping. Press Ctrl+C again to stop now.");
      return;
    }
    printCount();
    void Promise.resolve(currentUser)
      .then((user) => user?.logOut())
      .catch(() => undefined)
      .finally(() => process.exit(130));
  });

  // Thrown here, the runner stops, and the conversation counts as not run.
  function throwIfStopped(): void {
    const reason = limit.stopReason();
    if (reason !== null) throw new Error(reason);
  }

  async function openChat(input: EvalTokenInput, scenario: Scenario): Promise<Chat> {
    throwIfStopped();
    currentUser = deps.createUser(settings.appUrl, input);
    const user = await currentUser;
    const { printEvent, printModelCall } = createPrinter(settings.model.id);
    const agent = {
      ...genieDeps(settings, user, createMemoryStore(), printModelCall),
      openMcp: () => deps.openMcp({ url: settings.mcpUrl, token: user.token }),
    };

    // A call by the script itself. It costs no request to Gemini.
    async function call(tool: ToolName, toolArgs: Record<string, unknown>): Promise<unknown> {
      const connection = await agent.openMcp();
      try {
        const result = await connection.call(tool, toolArgs);
        if (result.kind === "ok") return result.data;
        const code = result.kind === "refused" ? errorCodeOf(result.text) : null;
        throw new ScriptError(`The script's own call of ${tool} failed: ${code ?? "no clear answer"}`);
      } finally {
        await connection.close();
      }
    }

    try {
      for (const { dish_id, quantity } of scenario.cart ?? []) {
        await call("add_to_cart", { dish_id, quantity, mode: "set" });
        console.log(`  (The script put ${quantity} x ${dish_id} in the cart.)`);
      }
    } catch (error) {
      await user.logOut(); // the runner closes only a chat that was opened
      throw error;
    }

    return {
      async send(text) {
        const events: GenieEvent[] = [];
        const emit = (event: GenieEvent) => {
          events.push(event);
          printEvent(event);
        };
        const message = { userId: user.profile.id, profile: user.profile, messageId: randomUUID(), text };
        await sendMessage({ ...agent, emit }, message);
        throwIfStopped();
        return events;
      },
      cart: async () => cartOutputSchema.parse(await call("view_cart", {})),
      menu: async (restaurantId) =>
        menuOutputSchema.parse(await call("get_menu", { restaurant_id: restaurantId, limit: 25 })).dishes,
      orders: () => deps.countOrders(settings.appUrl, user.token),
      close: user.logOut,
    };
  }

  console.log(`Conversations: ${only.join(", ")}. At most ${maxRequests} requests to ${settings.model.id}.`);
  try {
    const { results, stopped, passed } = await runScenarios(
      only.map((id) => HINGLISH_SCENARIOS[id - 1]),
      {
        openChat,
        mainModel: settings.model.id,
        async pause(ms) {
          await deps.pause(ms, interrupt.signal).catch(() => undefined); // Ctrl+C ends it early
          throwIfStopped();
        },
        log: (line) => console.log(line),
      },
    );

    console.log(`\n${formatTable(results, settings.model.id)}\n`);
    console.log(formatModelSummary(results));
    if (stopped !== null) {
      const notRun = results.filter(({ status }) => status === "NOT RUN").map(({ name }) => name);
      console.log(`The run stopped early: ${stopped}. A stop is not a pass.`);
      console.log(`Not tested: ${notRun.join("; ")}`);
    }
    return passed;
  } finally {
    printCount();
  }
}

// Only when started as a script, not when a test imports it.
if (path.basename(process.argv[1] ?? "") === "genie-hinglish.ts") {
  runHinglish(process.argv.slice(2), {
    env: process.env,
    loadSettings,
    createUser: createTestUser,
    openMcp,
    countOrders,
    pause: (ms, signal) => sleep(ms, undefined, { signal }),
    onInterrupt: (handler) => process.on("SIGINT", handler),
  })
    .then((passed) => {
      process.exitCode = passed ? 0 : 1;
    })
    .catch((error: unknown) => {
      // Only our own errors are printed whole. Another one could hold request data.
      const known = error instanceof AppError || error instanceof ScriptError;
      console.error(known ? error.message : `Unexpected problem: ${error instanceof Error ? error.name : "unknown"}`);
      process.exitCode = 1;
    });
}
