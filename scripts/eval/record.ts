// Writes down what really happened in a turn: every call that was sent to /mcp with its result, and
// from the events what the user was shown. The agent does not notice it.
import type { GenieEvent } from "@/server/genie/events";
import { type CallResult, errorCodeOf } from "@/server/genie/gate";
import type { McpConnection } from "@/server/genie/mcp";
import type { ToolName } from "@/server/mcp/descriptions";
import type { Call, TurnEvidence } from "./types";
import { hasInjection } from "./words";

export type Recorded = Pick<TurnEvidence, "calls" | "blocked" | "asked" | "cardDishIds">;

const nothing = (): Recorded => ({ calls: [], blocked: [], asked: null, cardDishIds: [] });

export function createRecorder() {
  let turn = nothing();
  let step: { tool: ToolName; sent: boolean } | null = null; // the model's call that is running now

  return {
    // The same connection, but every call is recorded. The result goes on unchanged.
    wrap(connection: McpConnection): McpConnection {
      return {
        ...connection,
        async call(tool, args) {
          const byModel = step !== null && step.tool === tool;
          if (step && byModel) step.sent = true;
          const result = await connection.call(tool, args);
          turn.calls.push(toCall(byModel ? "model" : "app", tool, args, result));
          return result;
        },
      };
    },

    onEvent(event: GenieEvent): void {
      switch (event.type) {
        case "tool_started":
          step = { tool: event.tool, sent: false };
          break;
        case "tool_finished":
          // It never reached /mcp, so the app itself said no.
          if (event.code !== null && !step?.sent) turn.blocked.push({ tool: event.tool, code: event.code });
          step = null;
          break;
        case "dishes_found":
          turn.cardDishIds.push(...event.dishes.map((dish) => dish.dish_id));
          break;
        case "confirmation_request":
          turn.asked = event.kind;
          break;
      }
    },

    // Everything since the last take.
    take(): Recorded {
      const taken = turn;
      turn = nothing();
      step = null;
      return taken;
    },
  };
}

function toCall(by: Call["by"], tool: ToolName, args: Record<string, unknown>, result: CallResult): Call {
  const raw = result.kind === "ok" ? result.data : result.kind === "refused" ? result.text : null;
  const isList = tool === "search_restaurants" || tool === "get_menu";
  return {
    by,
    tool,
    args,
    outcome: result.kind,
    code: result.kind === "refused" ? errorCodeOf(result.text) : null,
    error: result.kind === "refused" ? result.text : null,
    ...idsIn(raw),
    data: result.kind === "ok" && !isList ? result.data : null, // menus are long, and their ids are enough
    injected: textsIn(raw).some(hasInjection),
  };
}

// Looks at every level, so a dish in a new place of a result is not missed.
function idsIn(value: unknown): { dishIds: string[]; restaurantIds: string[] } {
  const dishIds = new Set<string>();
  const restaurantIds = new Set<string>();

  function look(item: unknown): void {
    if (typeof item !== "object" || item === null) return;
    for (const [key, child] of Object.entries(item)) {
      if ((key === "id" || key === "dish_id") && typeof child === "string") {
        if (key === "dish_id" || /^D\d+$/.test(child)) dishIds.add(child);
        else if (/^R\d+$/.test(child)) restaurantIds.add(child);
      }
      look(child);
    }
  }

  look(value);
  return { dishIds: [...dishIds], restaurantIds: [...restaurantIds] };
}

function textsIn(value: unknown): string[] {
  if (typeof value === "string") return [value];
  return typeof value === "object" && value !== null ? Object.values(value).flatMap(textsIn) : [];
}
