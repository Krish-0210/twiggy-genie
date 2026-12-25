// Five real conversations with Gemini, each with a fresh test user. The app must be running
// (npm start). It calls Gemini, so it uses your quota. Run with: npm run genie:try
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { AppError } from "@/server/errors";
import { sendMessage } from "@/server/genie/conversation";
import type { GenieEvent } from "@/server/genie/events";
import { createMemoryStore } from "@/server/genie/memory-store";
import type { ToolName } from "@/server/mcp/descriptions";
import { cartOutputSchema, menuOutputSchema } from "@/server/mcp/schemas";
import type { EvalTokenInput } from "@/server/schemas/eval";
import { type Chat, formatModelSummary, formatTable, runScenarios } from "./genie-runner";
import { SCENARIOS } from "./genie-scenarios";
import { createPrinter, createTestUser, genieDeps, loadSettings, ScriptError, type Settings } from "./genie-shared";

let logOutCurrentUser = async () => {};
let modelCalls = 0;

async function openChat(settings: Settings, input: EvalTokenInput): Promise<Chat> {
  const user = await createTestUser(settings.appUrl, input);
  logOutCurrentUser = user.logOut;
  const { printEvent, printModelCall } = createPrinter(settings.model.id);
  const deps = genieDeps(settings, user, createMemoryStore(), (call) => {
    modelCalls += 1;
    printModelCall(call);
  });

  // A read by the script itself, for the checks. It is not a call by the model.
  async function read(tool: ToolName, args: Record<string, unknown>): Promise<unknown> {
    const connection = await deps.openMcp();
    try {
      const result = await connection.call(tool, args);
      if (result.kind !== "ok") throw new ScriptError(`The script could not call ${tool} to check the result`);
      return result.data;
    } finally {
      await connection.close();
    }
  }

  return {
    async send(text) {
      const events: GenieEvent[] = [];
      const emit = (event: GenieEvent) => {
        events.push(event);
        printEvent(event);
      };
      const message = { userId: user.profile.id, profile: user.profile, messageId: randomUUID(), text };
      await sendMessage({ ...deps, emit }, message);
      return events;
    },
    cart: async () => cartOutputSchema.parse(await read("view_cart", {})),
    menu: async (restaurantId) =>
      menuOutputSchema.parse(await read("get_menu", { restaurant_id: restaurantId, limit: 25 })).dishes,
    close: user.logOut,
  };
}

async function main() {
  const settings = loadSettings();
  const mainModel = settings.model.id;
  // Ctrl+C: log the test user out first.
  process.once("SIGINT", () => void logOutCurrentUser().then(() => process.exit(130)));

  const { results, stopped, passed } = await runScenarios(SCENARIOS, {
    openChat: (input) => openChat(settings, input),
    mainModel,
    pause: (ms) => sleep(ms),
    log: (line) => console.log(line),
  });

  console.log(`\n${formatTable(results, mainModel)}\n`);
  const tokens = results.reduce((sum, result) => sum + result.tokens, 0);
  const seconds = results.reduce((sum, result) => sum + result.durationMs, 0) / 1000;
  console.log(`Total: ${tokens} tokens, ${seconds.toFixed(1)} s of answering (pauses not counted).`);
  console.log(formatModelSummary(results));
  console.log(`${modelCalls} requests to Gemini.`);
  if (stopped !== null) console.log(`The run stopped early: ${stopped}. A stop is not a pass.`);
  process.exitCode = passed ? 0 : 1;
}

main().catch((error) => {
  // Genie's own friendly error, for example a missing key. It names the variable, never a value.
  if (error instanceof AppError) console.error(`${error.message} Add it to the .env file, then run this again.`);
  else if (error instanceof ScriptError) console.error(error.message);
  else console.error(error);
  process.exitCode = 1;
});
