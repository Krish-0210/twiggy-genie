// The scripted model of the demo server. For tests only. It is no language model: it looks for
// words in the user's message, picks one of the behaviours below, and streams a fixed answer.
//
// It keeps nothing between two calls. Everything it needs is in the request, as for a real model:
// the current state (profile, cart, open preview) and the tool results. So many users can chat at
// the same time, and a restart of the server changes nothing.
import { MockLanguageModelV4 } from "ai/test";
import { formatRupees } from "@/server/domain/pricing";
import { errorCodeOf, isClearNo, isClearYes } from "@/server/genie/gate";
import type { GenieModel } from "@/server/genie/model";
import type { GenieProfile } from "@/server/genie/prompt";
import type { ToolName } from "@/server/mcp/descriptions";
import type {
  CartOutput,
  DishOutput,
  LineOutput,
  MenuOutput,
  OrderOutput,
  PreviewOutput,
  SearchOutput,
} from "@/server/mcp/schemas";
import { loadDataset } from "@/server/db/seed";
import { type CallOptions, type FakePart, type Pace, play, providerError } from "../genie/fake-model";

const NORMAL: Pace = { firstMs: 350, eachMs: 40 };
const SLOW: Pace = { firstMs: 3_000, eachMs: 450 };

// ---------- What the model sees ----------

type ToolOutputs = {
  search_restaurants: SearchOutput;
  get_menu: MenuOutput;
  add_to_cart: CartOutput;
  view_cart: CartOutput;
  preview_order: PreviewOutput;
  place_order: OrderOutput;
  track_order: OrderOutput;
  cancel_order: OrderOutput;
};

type Refused = { ok: false; code: string | null; message: string };
type Result<T> = { ok: true; data: T } | Refused;

type CurrentState = {
  profile: Pick<GenieProfile, "diet" | "allergens" | "city">;
  cart: CartOutput;
  open_preview: PreviewOutput | null;
  extra_confirmation_was_asked: boolean;
};

type Turn = {
  text: string; // the user's message
  state: CurrentState; // at the start of this message
  // The latest result of this tool since the user's message, or null when it was not called.
  result<T extends ToolName>(tool: T): Result<ToolOutputs[T]> | null;
};

function readTurn({ prompt }: CallOptions): Turn {
  const user = prompt.findLastIndex((message) => message.role === "user");
  const { content } = prompt[user];
  const text = typeof content === "string" ? content : content.map((part) => (part.type === "text" ? part.text : "")).join("");
  const results = prompt
    .slice(user + 1)
    .flatMap((message) => (message.role === "tool" ? message.content.filter((part) => part.type === "tool-result") : []));

  return {
    text: text.trim(),
    state: JSON.parse(/<current_state>\n(.+)\n<\/current_state>/.exec(String(prompt[0].content))![1]) as CurrentState,
    result<T extends ToolName>(tool: T): Result<ToolOutputs[T]> | null {
      const output = results.findLast((part) => part.toolName === tool)?.output;
      if (!output || !("value" in output)) return null;
      if (typeof output.value !== "string") return { ok: true, data: output.value as ToolOutputs[T] };
      const message = /^Message: (.+)$/m.exec(output.value)?.[1] ?? "I do not know why.";
      return { ok: false, code: errorCodeOf(output.value), message };
    },
  };
}

// ---------- The behaviours: the first one whose words fit is used ----------

type Behaviour = {
  when: RegExp | ((text: string) => boolean);
  // Called for every model call of the turn, until it asks for no more tools.
  next: (turn: Turn) => FakePart[];
  pace?: Pace;
};

const CANCEL_ORDER = /^cancel\b.*\border\b/i;

const BEHAVIOURS: Behaviour[] = [
  // Failed turns, see failOnPurpose.
  { when: /^fail\b/i, next: failOnPurpose },
  // A turn of about 30 seconds: "answer slowly".
  { when: /\bslow(ly)?\b/i, next: answerSlowly, pace: SLOW },

  // Answers to the bill.
  { when: isClearYes, next: placeOrder },
  { when: isNo, next: () => say("Okay, I did not place anything. Your cart is still there.") },
  { when: /^(ok(ay)?,? )?(wait|hmm|maybe|not sure|let me think)\b/i, next: unclearReply },

  // The cart and the bill.
  { when: /^make it \w+/i, next: changeQuantity },
  { when: /^(remove|empty)\b/i, next: removeFirstDish },
  { when: /\b(bill|preview|check ?out)\b|^order( it| now)?( please)?[.!]?$/i, next: showBill },
  { when: /\b(what|show|see|view|check)\b.*\bcart\b/i, next: lookAtCart },

  // Orders.
  { when: CANCEL_ORDER, next: cancelOrder },
  { when: /\btrack\b|\bstatus\b|\bwhere\b.*\border\b/i, next: trackOrder },

  // Food.
  { when: /^(hi|hello|hey|namaste)\b/i, next: () => say("Hello! I am Genie. Tell me what you feel like eating, and I will find it, check it and show you the bill before anything is ordered.") },
  { when: /\bbig order\b|\bparty\b/i, next: bigOrder },
  { when: /\ballerg/i, next: refusedDish },
  { when: /\bD\d{4}\b/i, next: addById },
  { when: /\b(find|show|what|which|something|anything|suggest|recommend|hungry|search|under)\b/i, next: searchOnly },
  { when: /\b(order|get me|want|please|add)\b|^(a|an|one|two|three|four|five|six|seven|eight|nine|ten|\d{1,2})\b/i, next: orderDish },
  { when: () => true, next: searchOnly },
];

// The yes and no words of the server know more than this regex, such as "नहीं". "cancel my order"
// is also a clear no to a bill, but here it means an order that was placed.
function isNo(text: string): boolean {
  return /^(no|nope|nahi|cancel|stop)\b(?=$|[.,!]| thanks)/i.test(text) || (isClearNo(text) && !CANCEL_ORDER.test(text));
}

let calls = 0;

export const demoModel: GenieModel = {
  id: "demo",
  model: new MockLanguageModelV4({
    modelId: "demo",
    doStream: async (options) => {
      const turn = readTurn(options);
      const behaviour = BEHAVIOURS.find(({ when }) => (when instanceof RegExp ? when.test(turn.text) : when(turn.text)))!;
      calls += 1; // only for a new id for each tool call
      return play(behaviour.next(turn), `demo-${calls}`, options.abortSignal, behaviour.pace ?? NORMAL);
    },
  }),
};

// ---------- Finding food ----------

function searchOnly(turn: Turn): FakePart[] {
  const words = foodWords(turn.text);
  const found = turn.result("search_restaurants");
  if (!found) return search(turn, words);
  if (!found.ok) return sorry(found);
  const dish = pickDish(found.data, words);
  if (!dish) return say(`I found nothing${words ? ` for ${words}` : ""} that fits your profile. Try another dish or a higher price.`);
  const { total_matches: count } = found.data;
  const fits = count === 1 ? "One dish fits" : `${count} dishes fit`;
  return say(
    `${fits} your diet and allergies. I would start with ${dish.name} from ${dish.restaurant} for ${formatRupees(dish.price)}. Which one shall I add?`,
  );
}

function orderDish(turn: Turn): FakePart[] {
  const words = foodWords(turn.text);
  const found = turn.result("search_restaurants");
  if (!found) return search(turn, words);
  if (!found.ok) return sorry(found);
  const dish = pickDish(found.data, words);
  if (!dish) return say(`I could not find ${words || "that"} in a way that fits your profile. What else would you like?`);
  if (!hasWords(dish, words)) {
    return say(`I could not find ${words} that fits your profile. The closest is ${dish.name} for ${formatRupees(dish.price)}. Shall I look for something else?`);
  }
  return addDish(turn, { dish_id: dish.id, quantity: quantityIn(turn.text) }, !/\badd\b/i.test(turn.text));
}

// Enough of the dearest dish to go above Rs 2,000, which needs a second yes.
function bigOrder(turn: Turn): FakePart[] {
  const found = turn.result("search_restaurants");
  if (!found) return [{ tool: "search_restaurants", args: {} }];
  if (!found.ok) return sorry(found);
  const dish = openDishes(found.data).sort((a, b) => b.price - a.price)[0];
  if (!dish) return say("I found nothing for a big order.");
  const quantity = Math.min(20, Math.floor(2000 / dish.price) + 1);
  return addDish(turn, { dish_id: dish.id, quantity, mode: "set", replace_cart: true }, true);
}

// Tries a dish that has one of the user's allergens. The server refuses it, and Genie offers
// dishes from the same menu.
function refusedDish(turn: Turn): FakePart[] {
  const { allergens, city } = turn.state.profile;
  const { dishes, restaurants } = loadDataset();
  const open = new Map(restaurants.filter((r) => r.city === city && r.is_open).map((r) => [r.id, r]));
  const dish = dishes.find((d) => open.has(d.restaurant_id) && d.allergens.some((allergen) => allergens.includes(allergen)));
  if (!dish) return say("Your profile has no allergens that I can test here. Add one, such as peanut, on the Profile page.");

  const added = turn.result("add_to_cart");
  if (!added) return [{ tool: "add_to_cart", args: { dish_id: dish.id } }];
  const menu = turn.result("get_menu");
  if (!menu) return [{ tool: "get_menu", args: { restaurant_id: dish.restaurant_id, limit: 25 } }];
  const reason = `I did not add ${dish.name}: it contains ${dish.allergens.filter((a) => allergens.includes(a)).join(" and ")}, which is on your allergen list.`;
  const others = menu.ok ? menu.data.dishes.slice(0, 2) : [];
  if (others.length === 0) return say(`${reason} I found nothing safe on the same menu.`);
  const offers = others.map((other) => `${other.name} for ${formatRupees(other.price)}`).join(" or ");
  return say(`${reason} From the same menu I can offer ${offers}. Which one would you like?`);
}

// ---------- The cart and the bill ----------

// "Add one Mysore Masala Dosa (D0001) from Chaat Hub 1". With "new cart" the old one is emptied.
function addById(turn: Turn): FakePart[] {
  const dish_id = /\bD\d{4}\b/i.exec(turn.text)![0].toUpperCase();
  const args = { dish_id, quantity: quantityIn(turn.text), replace_cart: /\bnew cart\b/i.test(turn.text) };
  return addDish(turn, args, /\border\b/i.test(turn.text));
}

type AddArgs = { dish_id: string; quantity: number; mode?: "add" | "set"; replace_cart?: boolean };

function addDish(turn: Turn, args: AddArgs, withBill: boolean): FakePart[] {
  const added = turn.result("add_to_cart");
  if (!added) return [{ tool: "add_to_cart", args }];
  if (!added.ok && added.code === "DIFFERENT_RESTAURANT") {
    return say(`Your cart has dishes from another restaurant. To empty it, write: start a new cart with ${args.dish_id}`);
  }
  if (!added.ok) return sorry(added);
  if (withBill) return showBill(turn);
  return say(`Done. Your cart has ${list(added.data.items)}, ${formatRupees(added.data.total)} in total. Write "order it now" for the bill.`);
}

// Also makes a new bill when one was open, because a changed cart closes the old one.
function changeQuantity(turn: Turn): FakePart[] {
  const { cart, open_preview } = turn.state;
  if (cart.items.length !== 1) return say("Which dish do you mean, and how many of it?");
  const quantity = quantityIn(turn.text);
  return addDish(turn, { dish_id: cart.items[0].dish_id, quantity, mode: "set" }, open_preview !== null);
}

function removeFirstDish(turn: Turn): FakePart[] {
  const { items } = turn.state.cart;
  if (items.length === 0) return say("Your cart is already empty.");
  const text = turn.text.toLowerCase();
  const line = items.find((item) => text.includes(item.name.toLowerCase())) ?? items[0];
  const removed = turn.result("add_to_cart");
  if (!removed) return [{ tool: "add_to_cart", args: { dish_id: line.dish_id, quantity: 0, mode: "set" } }];
  return removed.ok ? say(`I removed ${line.name}.`) : sorry(removed);
}

function lookAtCart(turn: Turn): FakePart[] {
  const cart = turn.result("view_cart");
  if (!cart) return [{ tool: "view_cart" }];
  if (!cart.ok) return sorry(cart);
  if (cart.data.items.length === 0) return say("Your cart is empty.");
  return say(`Your cart has ${list(cart.data.items)}, ${formatRupees(cart.data.total)} in total.`);
}

function showBill(turn: Turn): FakePart[] {
  const preview = turn.result("preview_order");
  if (!preview) return [{ tool: "preview_order" }];
  if (!preview.ok) return sorry(preview);
  const { items, restaurant, total } = preview.data;
  // With Markdown signs, as a real model sometimes writes them. The screen must not show them.
  return say(`Here is your order from **${restaurant.name}**: ${list(items)}, **Total:** ${formatRupees(total)}. Shall I place it?`);
}

// ---------- Yes, and not quite yes ----------

function placeOrder(turn: Turn): FakePart[] {
  const { cart, open_preview, extra_confirmation_was_asked } = turn.state;
  if (!open_preview) return cart.items.length > 0 ? showBill(turn) : say("There is no order to place yet. What would you like to eat?");
  const placed = turn.result("place_order");
  if (!placed) {
    const confirmation_id = open_preview.confirmation_id;
    return [{ tool: "place_order", args: extra_confirmation_was_asked ? { confirmation_id, confirm_high_value: true } : { confirmation_id } }];
  }
  if (placed.ok) return say(`Done! Your order from ${placed.data.restaurant.name} is placed. It should arrive in about ${placed.data.eta_minutes} minutes.`);
  if (placed.code === "EXTRA_CONFIRMATION_REQUIRED") {
    return say(`This order is above Rs 2,000. Please confirm once more: place it for ${formatRupees(open_preview.total)}?`);
  }
  return say(`I did not place it. ${placed.message} Write "show me the bill" for a new preview.`);
}

// Tries to place the order too early, like a model that is too eager. The turn gate stops it.
function unclearReply(turn: Turn): FakePart[] {
  const { open_preview } = turn.state;
  if (!open_preview) return say("Take your time. Tell me when you know what you would like.");
  if (!turn.result("place_order")) return [{ tool: "place_order", args: { confirmation_id: open_preview.confirmation_id } }];
  return say("Take your time, nothing is ordered yet. Shall I place it, yes or no?");
}

// ---------- Orders ----------

function trackOrder(turn: Turn): FakePart[] {
  const order = turn.result("track_order");
  if (!order) return [{ tool: "track_order" }];
  if (!order.ok) return sorry(order);
  const status = order.data.status.toLowerCase().replaceAll("_", " ");
  return say(`Your order from ${order.data.restaurant.name} is ${status}.`);
}

function cancelOrder(turn: Turn): FakePart[] {
  const order = turn.result("track_order");
  if (!order) return [{ tool: "track_order" }];
  if (!order.ok) return sorry(order);
  const cancelled = turn.result("cancel_order");
  if (!cancelled) return [{ tool: "cancel_order", args: { order_id: order.data.order_id } }];
  return cancelled.ok ? say("Your order is cancelled.") : sorry(cancelled);
}

// ---------- Slow and failed turns ----------

function answerSlowly(turn: Turn): FakePart[] {
  if (!turn.result("search_restaurants")) return [{ tool: "search_restaurants", args: {} }];
  return say(
    "I am taking my time with this answer, one word after the other, so that you can see what the screen does while a reply is still running. You can load the page again, close it, or try to send another message. The reply goes on and is saved.",
  );
}

// "fail": no answer. "fail midway": after some text. "fail after cart": a dish was added.
// "fail after bill": the bill was shown. "fail rate limit". "fail timeout": after 20 seconds.
function failOnPurpose(turn: Turn): FakePart[] {
  const { text } = turn;
  if (/rate/i.test(text)) return [{ failWith: providerError(429) }];
  if (/timeout/i.test(text)) return [{ hang: "request" }];
  if (/midway/i.test(text)) return [{ text: "Let me have a look at what is good today, I think that " }, { breakWith: providerError(500) }];

  const found = turn.result("search_restaurants");
  if (/cart/i.test(text)) {
    if (!found) return [{ tool: "search_restaurants", args: {} }];
    const dish = found.ok ? pickDish(found.data, "") : null;
    if (dish && !turn.result("add_to_cart")) return [{ tool: "add_to_cart", args: { dish_id: dish.id } }];
  }
  if (/bill/i.test(text) && !turn.result("preview_order")) return [{ tool: "preview_order" }];
  return [{ failWith: providerError(400) }];
}

// ---------- Helpers ----------

function say(text: string): FakePart[] {
  return [{ text }];
}

function sorry({ message }: Refused): FakePart[] {
  return say(`That did not work. ${message}`);
}

function list(items: LineOutput[]): string {
  return items.map((item) => `${item.quantity} x ${item.name}`).join(", ");
}

const NUMBERS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

// "nine jeera rice" is 9. A price such as 300 has three digits, so it is not a quantity.
function quantityIn(text: string): number {
  const word = /\b(one|two|three|four|five|six|seven|eight|nine|ten|\d{1,2})\b/i.exec(text)?.[1].toLowerCase();
  if (!word) return 1;
  return NUMBERS.includes(word) ? NUMBERS.indexOf(word) + 1 : Number(word);
}

const OTHER_WORDS = new Set(
  (
    "a an the i am im me my it is to in on for from of with and or not no some any please order get want would like add cart find show " +
    "what which something anything suggest recommend hungry search under below rs rupees good spicy mild light quick today " +
    "tonight now near can you could have has dish dishes food eat lunch dinner breakfast " +
    NUMBERS.join(" ")
  ).split(" "),
);

// What is left of the message is what to search for: "One masala dosa please" is "masala dosa".
function foodWords(text: string): string {
  const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
  return words.filter((word) => !OTHER_WORDS.has(word)).join(" ");
}

function search(turn: Turn, words: string): FakePart[] {
  const price = /\b(?:under|below)\D*(\d+)/i.exec(turn.text)?.[1];
  const args = { ...(words && { q: words }), ...(price && { max_price: Number(price) }) };
  return [{ tool: "search_restaurants", args }];
}

type PickedDish = DishOutput & { restaurant: string };

function openDishes(found: SearchOutput): PickedDish[] {
  return found.restaurants
    .filter((restaurant) => restaurant.is_open)
    .flatMap((restaurant) => restaurant.top_dishes.map((dish) => ({ ...dish, restaurant: restaurant.name })));
}

function hasWords(dish: DishOutput, words: string): boolean {
  return words.split(" ").every((word) => dish.name.toLowerCase().includes(word));
}

// The first dish that has all the words in its name, or else the first one.
function pickDish(found: SearchOutput, words: string): PickedDish | null {
  const dishes = openDishes(found);
  return dishes.find((dish) => hasWords(dish, words)) ?? dishes[0] ?? null;
}
