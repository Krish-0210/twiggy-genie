// What the two Genie scripts share: the settings, a fresh test user from the running app, and
// printing a chat in the terminal. Neither the key nor the token is ever printed.
import { existsSync } from "node:fs";
import type { GenieDeps, ConversationStore } from "@/server/genie/conversation";
import type { GenieEvent } from "@/server/genie/events";
import { GATE_REFUSALS } from "@/server/genie/gate";
import { openMcp } from "@/server/genie/mcp";
import { createGeminiModel, type GenieModel } from "@/server/genie/model";
import { formatModelCall, type ModelCall } from "@/server/genie/model-calls";
import type { GenieProfile } from "@/server/genie/prompt";
import { getEnv } from "@/server/env";
import { formatRupees } from "@/server/domain/pricing";
import type { CartOutput, PreviewOutput } from "@/server/mcp/schemas";
import type { EvalTokenInput } from "@/server/schemas/eval";

// A problem with one friendly line for the user. It is printed without a stack trace.
export class ScriptError extends Error {}

// ---------- Settings ----------

export type Settings = {
  model: GenieModel;
  fallbackModel: GenieModel | null;
  appUrl: string; // the app that serves /mcp, for example http://127.0.0.1:3000
  mcpUrl: string;
};

// Reads .env. A variable that the shell has already set keeps its value, also when it is empty.
// Throws before anything else happens when the key or the model is missing.
export function loadSettings(): Settings {
  if (existsSync(".env")) process.loadEnvFile(".env");
  const env = getEnv();
  const apiKey = env.GEMINI_API_KEY;
  const fallback = env.GEMINI_FALLBACK_MODEL;
  return {
    model: createGeminiModel({ apiKey, model: env.GEMINI_MODEL }),
    fallbackModel: fallback ? createGeminiModel({ apiKey, model: fallback }) : null,
    appUrl: new URL(env.GENIE_MCP_URL).origin,
    mcpUrl: env.GENIE_MCP_URL,
  };
}

// ---------- A test user ----------

export type TestUser = {
  token: string;
  profile: GenieProfile & { id: string };
  logOut(): Promise<void>; // safe to call twice
};

export async function createTestUser(appUrl: string, input: EvalTokenInput): Promise<TestUser> {
  async function request(path: string, init: RequestInit): Promise<Response> {
    let response: Response;
    try {
      response = await fetch(`${appUrl}${path}`, { ...init, signal: AbortSignal.timeout(10_000) });
    } catch {
      throw new ScriptError(`Cannot reach the app at ${appUrl}. Start it with "npm start", then run this again.`);
    }
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
      const reason = body?.error?.message ?? "no details";
      throw new ScriptError(`The app at ${appUrl} answered ${response.status} to ${path}: ${reason}`);
    }
    return response;
  }

  const created = await request("/api/eval/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const { token } = (await created.json()) as { token: string };
  const headers = { Authorization: `Bearer ${token}` };
  const profile = (await (await request("/api/profile", { headers })).json()) as TestUser["profile"];

  let loggingOut: Promise<void> | null = null;
  return {
    token,
    profile,
    logOut: () =>
      (loggingOut ??= request("/api/auth/logout", { method: "POST", headers }).then(
        () => undefined,
        () => console.error("Could not log the test user out. Its token expires by itself."),
      )),
  };
}

// ---------- The agent ----------

export function genieDeps(
  settings: Settings,
  user: TestUser,
  store: ConversationStore,
  logModelCall: (call: ModelCall) => void,
): GenieDeps {
  return {
    model: settings.model,
    fallbackModel: settings.fallbackModel,
    openMcp: () => openMcp({ url: settings.mcpUrl, token: user.token }),
    store,
    now: () => new Date(),
    logModelCall,
  };
}

// ---------- Printing ----------

// Returns the functions that print the events and the model calls of a chat, as they arrive.
export function createPrinter(mainModel: string) {
  let inReply = false; // the reply is written piece by piece, so its line is still open

  function line(text: string): void {
    if (inReply) process.stdout.write("\n");
    inReply = false;
    console.log(text);
  }

  function printEvent(event: GenieEvent): void {
    switch (event.type) {
      case "preview_closed":
        line("  The order preview is closed, because the user said no.");
        break;
      case "text_delta":
        if (!inReply) process.stdout.write("Genie: ");
        process.stdout.write(event.text.replace(/^\n+/, inReply ? "$&" : ""));
        inReply = true;
        break;
      case "tool_finished": {
        let result = "ok";
        if (event.code !== null) {
          const byGate = Object.hasOwn(GATE_REFUSALS, event.code);
          result = `${byGate ? "blocked by the app's rules" : "refused"}: ${event.code}`;
        }
        line(`  [tool] ${event.tool}: ${result} (${event.duration_ms} ms)`);
        break;
      }
      case "dishes_found":
        line(`  Dishes shown: ${event.dishes.map((dish) => `${dish.name} (${formatRupees(dish.price)})`).join(", ")}`);
        break;
      case "cart_updated":
        line(cartBlock(event.cart));
        break;
      case "order_preview":
        line(previewBlock(event.preview));
        break;
      case "confirmation_request": {
        const what = event.kind === "high_value" ? "the extra yes for this large order" : "your yes";
        line(`  Waiting for ${what}: ${formatRupees(event.total)}.`);
        break;
      }
      case "order_updated": {
        const { order_id, status, total, eta_minutes } = event.order;
        line(`  Order ${order_id}: ${status}, ${formatRupees(total)}, ETA ${eta_minutes} min`);
        break;
      }
      case "error":
        line(`Error ${event.code}: ${event.message} ${event.next_step}`);
        break;
      case "done": {
        let model = event.model ?? "no model answered";
        if (event.model !== null && event.model !== mainModel) {
          model = `${event.model} (FALLBACK, because ${mainModel} did not answer)`;
        }
        line(
          `  (${model}; ${event.tool_calls} tool calls; ${event.input_tokens} tokens in, ` +
            `${event.output_tokens} out; ${(event.duration_ms / 1000).toFixed(1)} s)`,
        );
        break;
      }
    }
  }

  return { printEvent, printModelCall: (call: ModelCall) => line(`  [model] ${formatModelCall(call)}`) };
}

type Lines = CartOutput["items"];

function itemLines(items: Lines): string[] {
  return items.map((item) => `    ${item.quantity} x ${item.name}: ${formatRupees(item.line_total)}`);
}

function cartBlock(cart: CartOutput): string {
  if (cart.items.length === 0) return "  Cart: empty";
  const lines = [`  Cart from ${cart.restaurant?.name}:`, ...itemLines(cart.items)];
  lines.push(`    Total: ${formatRupees(cart.total)}`);
  if (cart.budget_message) lines.push(`    Note: ${cart.budget_message}`);
  return lines.join("\n");
}

function previewBlock(preview: PreviewOutput): string {
  return [
    `  Order preview from ${preview.restaurant.name}:`,
    ...itemLines(preview.items),
    `    Total: ${formatRupees(preview.total)}`,
    `    Deliver to: ${preview.delivery_address.line}`,
    `    ETA: ${preview.eta_minutes} min`,
    ...preview.warnings.map((warning) => `    Warning: ${warning.message}`),
  ].join("\n");
}
