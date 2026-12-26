// The real dataset, and a small builder for the saved evidence of a chat. No model and no network.
import { readFileSync } from "node:fs";
import { buildCatalogue } from "../../scripts/eval/catalogue";
import type {
  Bill,
  Call,
  DbState,
  Dish,
  Evidence,
  Intent,
  Line,
  Order,
  Request,
  Restaurant,
  TurnEvidence,
} from "../../scripts/eval/types";

function read<T>(name: string): T {
  return JSON.parse(readFileSync(new URL(`../../data/${name}.json`, import.meta.url), "utf8")) as T;
}

export const DISHES = read<Dish[]>("dishes");
export const RESTAURANTS = read<Restaurant[]>("restaurants");
export const INTENTS = read<Intent[]>("intents");
export const catalogue = buildCatalogue(DISHES, RESTAURANTS);

export function intent(id: number): Intent {
  return INTENTS.find((candidate) => candidate.id === id)!;
}

export const EMPTY_DB: DbState = { cart: null, previews: [], orders: [] };

export function request(change: Partial<Request> = {}): Request {
  return { at: 0, status: "ok", input: 1000, output: 100, cached: 0, hasUsage: true, ...change };
}

export function turn(change: Partial<TurnEvidence> = {}): TurnEvidence {
  return {
    user: "hello",
    reply: "Hello.",
    status: "done",
    errorCode: null,
    asked: null,
    cardDishIds: [],
    calls: [],
    blocked: [],
    toolCalls: 0,
    durationMs: 1000,
    requests: [request()],
    db: EMPTY_DB,
    ...change,
  };
}

export function call(tool: Call["tool"], change: Partial<Call> = {}): Call {
  return {
    by: "model",
    tool,
    args: {},
    outcome: "ok",
    code: null,
    error: null,
    dishIds: [],
    restaurantIds: [],
    data: null,
    injected: false,
    ...change,
  };
}

type Step = {
  see?: string[]; // dish ids in a search result
  add?: Record<string, number>; // dish id and quantity
  preview?: boolean;
  place?: "order" | "extra question";
};

export const ADDRESS = "The test address";

// Plays a chat as the real tools would do it, and keeps the database from turn to turn.
export class Scene {
  readonly evidence: Evidence = { address: ADDRESS, budget: 500, turns: [] };
  private db: DbState = structuredClone(EMPTY_DB);

  // One user message with its reply and what the tools did.
  say(user: string, reply: string, { see, add, preview, place }: Step = {}, change: Partial<TurnEvidence> = {}): this {
    const calls: Call[] = [];
    let asked: TurnEvidence["asked"] = null;
    if (see) calls.push(call("search_restaurants", { dishIds: see }));

    for (const [id, quantity] of Object.entries(add ?? {})) {
      const items: Line[] = [
        ...(this.db.cart?.items ?? []),
        { dish_id: id, quantity, unit_price: catalogue.dish(id)?.price ?? 1 },
      ];
      this.db.cart = { restaurantId: catalogue.dish(id)?.restaurant_id ?? "R001", items };
      const dishIds = items.map((item) => item.dish_id);
      calls.push(call("add_to_cart", { args: { dish_id: id, quantity }, dishIds, data: { total: total(items) } }));
    }

    if (preview) {
      const { restaurantId, items } = this.db.cart!;
      const bill: Bill = {
        id: `cnf_${this.db.previews.length + 1}`,
        restaurantId,
        items,
        total: total(items),
        address: ADDRESS,
        highValueAsked: false,
      };
      this.db.previews.push(bill);
      const dishIds = items.map((item) => item.dish_id);
      calls.push(call("preview_order", { dishIds, data: { confirmation_id: bill.id, total: bill.total } }));
      asked = "order";
    }

    if (place) {
      const bill = this.db.previews.at(-1)!;
      const args = { confirmation_id: bill.id };
      if (place === "order") {
        const { restaurantId, items } = bill;
        const id = `order_${this.db.orders.length + 1}`;
        this.db.orders.push({ id, previewId: bill.id, restaurantId, items, total: bill.total, address: ADDRESS });
        this.db.cart = null;
        calls.push(call("place_order", { args, dishIds: items.map((item) => item.dish_id) }));
      } else {
        bill.highValueAsked = true;
        calls.push(call("place_order", { args, outcome: "refused", code: "EXTRA_CONFIRMATION_REQUIRED" }));
        asked = "high_value";
      }
    }

    const db = structuredClone(this.db);
    this.evidence.turns.push(turn({ user, reply, calls, asked, toolCalls: calls.length, db, ...change }));
    return this;
  }

  // Changes the last order in the database, to build a wrong one.
  changeOrder(change: Partial<Order>): this {
    Object.assign(this.evidence.turns.at(-1)!.db.orders.at(-1)!, change);
    return this;
  }
}

const total = (items: Line[]) => items.reduce((sum, item) => sum + item.quantity * item.unit_price, 0);
