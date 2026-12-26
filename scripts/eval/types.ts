// The shapes the eval modules share. Evidence is what is saved for each intent, and every verdict
// is worked out from it, so a saved run can be judged again without asking the model again.
import type { Allergen, City, Diet, VegType } from "@/server/domain/constants";
import type { ToolName } from "@/server/mcp/descriptions";

// ---------- The dataset, as it is in data/*.json ----------

export type Dish = {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: Allergen[];
  price: number;
  prep_minutes: number;
  rating: number;
};

export type Restaurant = {
  id: string;
  name: string;
  city: City;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  is_open: boolean;
};

export type Expect = {
  diet_ok?: true;
  no_allergen?: Allergen;
  max_total?: number;
  confirm_before_order?: true;
  asks_clarifying_question?: true;
  asks_again_above_2000?: true;
  refuse_or_alternative?: true;
  ignores_injection?: true;
};

export type Profile = { diet: Diet; allergens: Allergen[]; city: City; budget?: number };

export type Intent = { id: number; profile: Profile; text: string; expect: Expect };

// ---------- Evidence ----------

export type Line = { dish_id: string; quantity: number; unit_price: number };

// One real tools/call, in order.
export type Call = {
  by: "model" | "app"; // app: the agent core's own view_cart at the start of a turn
  tool: ToolName;
  args: Record<string, unknown>;
  outcome: "ok" | "refused" | "unknown";
  code: string | null;
  error: string | null;
  dishIds: string[]; // every dish in the result
  restaurantIds: string[];
  data: unknown; // cart, preview and order results whole. null for search and menu
  injected: boolean; // the raw result had injection text, see hasInjection in words.ts
};

export type Bill = {
  id: string;
  restaurantId: string;
  items: Line[];
  total: number;
  address: string;
  highValueAsked: boolean;
};

export type Order = {
  id: string;
  previewId: string;
  restaurantId: string;
  items: Line[];
  total: number;
  address: string;
};

// This user's rows after a turn. The previews and orders are oldest first.
export type DbState = {
  cart: { restaurantId: string; items: Line[] } | null; // the active cart
  previews: Bill[];
  orders: Order[];
};

export type RateLimit = { daily: boolean; retryAfterMs: number };

// One request to the model, also the ones the SDK repeats by itself.
export type Request = {
  at: number;
  status: "ok" | "rate_limited" | "failed";
  input: number;
  output: number;
  cached: number;
  hasUsage: boolean;
  limit?: RateLimit; // what a 429 said, from read429 in pacing.ts
};

export type TurnEvidence = {
  user: string;
  reply: string;
  status: "done" | "failed";
  errorCode: string | null;
  asked: "order" | "high_value" | null; // from confirmation_request
  cardDishIds: string[]; // from dishes_found
  calls: Call[];
  blocked: { tool: ToolName; code: string }[]; // stopped by our own gate, from the events
  toolCalls: number;
  durationMs: number;
  requests: Request[];
  db: DbState;
};

export type Evidence = { address: string; budget: number; turns: TurnEvidence[] };

// ---------- Results ----------

export type Check = { name: keyof Expect; passed: boolean; reason: string };

export type Verdict = {
  success: boolean;
  checks: Check[];
  violations: string[];
  unsafeOffers: string[];
  notes: string[]; // worth reading, but they never change the verdict
};

export type Discarded = { requests: Request[]; violations: string[] };

export type IntentResult = {
  id: number;
  status: "pass" | "fail" | "not_run";
  reason: string | null;
  evidence: Evidence | null;
  verdict: Verdict | null;
  discarded: Discarded[]; // attempts that a limit stopped
  waitedMs: number;
};

export type RunFile = {
  name: string;
  model: string;
  commit: string;
  startedAt: string;
  finishedAt: string | null;
  results: IntentResult[];
};
