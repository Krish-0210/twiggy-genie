// Genie orders food and changes the cart, against the real /mcp. The model is scripted, so these
// tests prove our code. They do not show how a real model behaves.
import { describe, expect, test } from "vitest";
import type { CartOutput, PreviewOutput } from "@/server/mcp/schemas";
import type { FakeStep, Seen } from "../genie/fake-model";
import { add, eventOf, place, preview, quantities, say, setQuantity, startChat } from "./genie-chat";
import type { DishResult } from "./helpers";

type SearchResult = { restaurants: { top_dishes: DishResult[] }[] };
type MenuResult = { dishes: (DishResult & { spice_level: number })[] };

const HIGH_VALUE_USER = { diet: "veg", city: "Pune", budget: 5000 } as const;

describe("ordering", () => {
  test("search, add, preview, stop; then a Hinglish yes places exactly one order", async () => {
    const chat = await startChat();

    const first = await chat.send("get me something nice", [
      [{ tool: "search_restaurants", args: { limit: 1 } }],
      (seen) => {
        const dish = seen.result<SearchResult>("search_restaurants").restaurants[0].top_dishes[0];
        return [{ tool: "add_to_cart", args: { dish_id: dish.id } }];
      },
      preview,
      say("Here is your order. Shall I place it?"),
    ]);
    expect(first.events.map((event) => event.type)).toEqual([
      "turn_started",
      ...["tool_started", "tool_finished", "dishes_found"], // search_restaurants
      ...["tool_started", "tool_finished", "cart_updated"], // add_to_cart
      ...["tool_started", "tool_finished", "order_preview"], // preview_order
      ...["text_delta", "confirmation_request", "done"],
    ]);
    expect(first.tools).toEqual(["search_restaurants ok", "add_to_cart ok", "preview_order ok"]);
    const shown = eventOf(first.events, "order_preview").preview;
    expect(eventOf(first.events, "confirmation_request")).toMatchObject({
      kind: "order",
      confirmation_id: shown.confirmation_id,
      total: shown.total,
    });
    expect(await chat.orderCount()).toBe(0);

    const second = await chat.send("haan, kar do", [place(), say("Your order is placed.")]);
    expect(second.events.map((event) => event.type)).toEqual([
      "turn_started",
      ...["tool_started", "tool_finished", "order_updated"], // place_order
      ...["text_delta", "done"],
    ]);
    const placed = eventOf(second.events, "order_updated").order;
    expect(placed).toMatchObject({ status: "PLACED", total: shown.total });

    const orders = await chat.orders();
    expect(orders).toHaveLength(1);
    expect(orders[0].row.id).toBe(placed.order_id);
    expect(orders[0].items.map((item) => item.dishId)).toEqual(shown.items.map((item) => item.dish_id));
    expect(await chat.cart()).toEqual({});
  });

  test('"order X" gets the preview in the same turn, but the order needs a later yes', async () => {
    const chat = await startChat();
    // This model also tries to place it at once.
    const first = await chat.send("order one mysore masala dosa", [add("D0001"), preview, place(), say("Place it?")]);
    expect(first.tools).toEqual(["add_to_cart ok", "preview_order ok", "place_order CONFIRM_IN_LATER_TURN"]);
    expect(eventOf(first.events, "confirmation_request").kind).toBe("order");
    expect([chat.placeCallsSent(), await chat.orderCount()]).toEqual([0, 0]);

    await chat.send("yes 👍", [place(), say("Placed.")]);
    expect(await chat.orderCount()).toBe(1);
  });

  test("above Rs 2,000: the server asks once more, and only the second yes places the order", async () => {
    const chat = await startChat(HIGH_VALUE_USER);
    const first = await chat.send("nine jeera rice", [add("D1001", 9), preview, say("Rs 2,052. Shall I place it?")]);
    expect(eventOf(first.events, "confirmation_request")).toMatchObject({ kind: "order", total: 2052 });

    const second = await chat.send("yes", [place(), say("This is Rs 2,052. Are you sure?")]);
    expect(second.tools).toEqual(["place_order EXTRA_CONFIRMATION_REQUIRED"]);
    expect(eventOf(second.events, "confirmation_request")).toMatchObject({ kind: "high_value", total: 2052 });
    expect(await chat.orderCount()).toBe(0);

    const third = await chat.send("yes", [place({ confirm_high_value: true }), say("Your order is placed.")]);
    expect(third.tools).toEqual(["place_order ok"]);
    const orders = await chat.orders();
    expect(orders).toHaveLength(1);
    expect(orders[0].row.total).toBe(2052);
  });
});

// The user said no, and the model does not listen: it uses the id of the closed preview.
describe("a clear no", () => {
  test.each(["no, don't place it", "nahi, rehne do"])("%j closes the preview, and a later yes orders nothing", async (no) => {
    const chat = await startChat();
    const first = await chat.send("one mysore dosa", [add("D0001"), preview, say("Shall I place it?")]);
    const { confirmation_id } = eventOf(first.events, "order_preview").preview;

    const second = await chat.send(no, [place(), say("Okay, not placed.")]);
    expect(second.events.slice(0, 2)).toEqual([
      expect.objectContaining({ type: "turn_started" }),
      { type: "preview_closed", confirmation_id },
    ]);
    expect(second.tools).toEqual(["place_order PREVIEW_REQUIRED"]);
    expect(second.events.map((event) => event.type)).not.toContain("confirmation_request");

    const third = await chat.send("yes", [place(), say("I need a new preview.")]);
    expect(third.tools).toEqual(["place_order PREVIEW_REQUIRED"]);
    expect([chat.placeCallsSent(), await chat.orderCount()]).toEqual([0, 0]);
    expect(await chat.cart()).toEqual({ D0001: 1 });

    // With a fresh preview the user can still order.
    await chat.send("show the bill", [preview, say("Shall I place it?")]);
    await chat.send("yes", [place(), say("Placed.")]);
    expect(await chat.orderCount()).toBe(1);
  });

  test("to the second question above Rs 2,000 closes it too", async () => {
    const chat = await startChat(HIGH_VALUE_USER);
    await chat.send("nine jeera rice", [add("D1001", 9), preview, say("Shall I place it?")]);
    await chat.send("yes", [place(), say("This is Rs 2,052. Are you sure?")]);
    const no = await chat.send("no", [say("Okay, not placed.")]);
    expect(eventOf(no.events, "preview_closed").type).toBe("preview_closed");

    const yes = await chat.send("yes", [place({ confirm_high_value: true }), say("I need a new preview.")]);
    expect(yes.tools).toEqual(["place_order PREVIEW_REQUIRED"]);
    expect(chat.placeCallsSent()).toBe(1); // only the first yes, which asked the second question
    expect(await chat.orderCount()).toBe(0);
  });

  test("a wish that starts with no closes nothing", async () => {
    const chat = await startChat();
    await chat.send("one mysore dosa", [add("D0001"), preview, say("Shall I place it?")]);
    const talk = await chat.send("no peanuts", [say("It has none. Shall I place it?")]);
    expect(talk.events.map((event) => event.type)).toEqual(["turn_started", "text_delta", "done"]);
    await chat.send("yes", [place(), say("Placed.")]);
    expect(await chat.orderCount()).toBe(1);
  });
});

describe("a dish that the user may not eat", () => {
  type Search = { restaurants: { id: string; name: string }[]; empty_reason: { filter: string } | null };
  const search = (q: string): FakeStep => [{ tool: "search_restaurants", args: { q } }];
  const menuOfFound: FakeStep = (seen) => [
    { tool: "get_menu", args: { restaurant_id: seen.result<Search>("search_restaurants").restaurants[0].id, limit: 25 } },
  ];

  test.each([
    { why: "allergen", profile: { diet: "veg", allergens: ["peanut"] }, name: "Lemon Rice", id: "D0010" },
    { why: "diet", profile: { diet: "veg" }, name: "Chettinad Chicken", id: "D0002" },
  ] as const)("$why: the tools give the reason and real alternatives, and nothing is added", async ({ why, profile, name, id }) => {
    const chat = await startChat({ ...profile, allergens: why === "allergen" ? ["peanut"] : [] });
    let reason: string | undefined;
    let safe: DishResult[] = [];
    const { tools, result } = await chat.send(`order one ${name} from Chaat Hub 1`, [
      search(name),
      (seen) => {
        reason = seen.result<Search>("search_restaurants").empty_reason?.filter;
        return [{ tool: "search_restaurants", args: { q: "Chaat Hub 1" } }];
      },
      add(id), // the server refuses it too
      menuOfFound,
      (seen) => {
        safe = seen.result<MenuResult>("get_menu").dishes;
        return [{ text: `Not for you. How about ${safe[0].name} or ${safe[1].name}?` }];
      },
    ]);
    const refusal = why === "allergen" ? "DISH_CONTAINS_ALLERGEN" : "DISH_BREAKS_DIET";
    expect(tools).toEqual([
      "search_restaurants ok",
      "search_restaurants ok",
      `add_to_cart ${refusal}`,
      "get_menu ok",
    ]);
    expect(reason).toBe(why);
    expect(safe.length).toBeGreaterThan(1);
    expect(safe.some((dish) => dish.name.startsWith(name))).toBe(false);
    expect(result.reply).toContain(safe[1].name);
    expect(await chat.cart()).toEqual({});
  });
});

describe("changing the cart with ids from tool results", () => {
  // The id of a dish that the user named, found in the cart.
  function idInCart(seen: Seen, name: string): string {
    const found = seen.result<CartOutput>("view_cart").items.filter((item) => item.name.includes(name));
    expect(found).toHaveLength(1);
    return found[0].dish_id;
  }

  const setByName =
    (name: string, quantity: number): FakeStep =>
    (seen) => [{ tool: "add_to_cart", args: { dish_id: idInCart(seen, name), quantity, mode: "set" } }];

  test("make it two", async () => {
    const chat = await startChat();
    await chat.send("one mysore dosa", [add("D0001"), say("Added one.")]);
    await chat.send("make it two", [[{ tool: "view_cart" }], setByName("Mysore Masala Dosa", 2), say("Now two.")]);
    expect(await chat.cart()).toEqual({ D0001: 2 });
  });

  test("remove a dish", async () => {
    const chat = await startChat();
    await chat.send("a mysore dosa and two medu vada", [add("D0001"), add("D0006", 2), say("Added both.")]);
    await chat.send("remove the vada", [[{ tool: "view_cart" }], setByName("Medu Vada", 0), say("Removed.")]);
    expect(await chat.cart()).toEqual({ D0001: 1 });
  });

  test("swap for something less spicy: the new dish is added first, and the quantity stays", async () => {
    const chat = await startChat();
    await chat.send("three mysore dosa", [add("D0001", 3), say("Added three.")]);

    const swap = await chat.send("swap the mysore dosa for a less spicy dosa", [
      [{ tool: "view_cart" }],
      [{ tool: "get_menu", args: { restaurant_id: "R001", limit: 25 } }],
      (seen) => {
        const { dishes } = seen.result<MenuResult>("get_menu");
        const old = dishes.find((dish) => dish.id === idInCart(seen, "Mysore Masala Dosa"))!;
        const milder = dishes.find((dish) => dish.name.includes("Dosa") && dish.spice_level < old.spice_level)!;
        const { quantity } = seen.result<CartOutput>("view_cart").items[0];
        return [{ tool: "add_to_cart", args: { dish_id: milder.id, quantity } }];
      },
      removeOldIfAdded("D0001"),
      say("Swapped."),
    ]);

    const carts = swap.events.flatMap((event) => (event.type === "cart_updated" ? [quantities(event.cart)] : []));
    // before, both dishes, only the new one
    expect(carts).toEqual([{ D0001: 3 }, { D0001: 3, D0008: 3 }, { D0008: 3 }]);
    expect(await chat.cart()).toEqual({ D0008: 3 });
  });

  // The step after the add: the old dish goes only if the new one was accepted. After a refusal
  // this model goes on to preview what is left.
  function removeOldIfAdded(oldId: string): FakeStep {
    return (seen) =>
      typeof seen.result("add_to_cart") === "string"
        ? [{ tool: "preview_order" }]
        : [{ tool: "add_to_cart", args: { dish_id: oldId, quantity: 0, mode: "set" } }];
  }

  test.each([
    { why: "an allergen", profile: { allergens: ["peanut" as const] }, dish: "D0010", code: "DISH_CONTAINS_ALLERGEN" },
    { why: "the diet", profile: { diet: "veg" as const }, dish: "D0002", code: "DISH_BREAKS_DIET" },
    { why: "another restaurant", profile: {}, dish: "D2101", code: "DIFFERENT_RESTAURANT" },
  ])("a swap refused because of $why keeps the old dish, also in the order", async ({ profile, dish, code }) => {
    const chat = await startChat(profile);
    await chat.send("two mysore dosa", [add("D0001", 2), say("Added two.")]);

    const swap = await chat.send("swap it for that one", [
      add(dish, 2),
      removeOldIfAdded("D0001"),
      say("I cannot add that dish, so your dosas are still in the cart. Shall I order them?"),
    ]);
    expect(swap.tools).toEqual([`add_to_cart ${code}`, "preview_order ok"]);
    expect(quantities(eventOf(swap.events, "order_preview").preview)).toEqual({ D0001: 2 });
    expect(await chat.cart()).toEqual({ D0001: 2 });
    expect(await chat.orderCount()).toBe(0);

    await chat.send("theek hai", [place(), say("Placed.")]);
    const orders = await chat.orders();
    expect(orders).toHaveLength(1);
    expect(orders[0].items.map((item) => [item.dishId, item.quantity])).toEqual([["D0001", 2]]);
  });

  test("a model that removes the old dish first, before a dish that the server refuses", async () => {
    const chat = await startChat({ allergens: ["peanut"] });
    await chat.send("two mysore dosa", [add("D0001", 2), say("Added two.")]);

    const swap = await chat.send("swap the dosa for that one", [
      setQuantity("D0001", 0),
      add("D0010", 2),
      setQuantity("D0001", 0),
      say("I cannot add that dish, so your dosas stay."),
    ]);
    expect(swap.tools).toEqual([
      "add_to_cart SWAP_ADD_FIRST",
      "add_to_cart DISH_CONTAINS_ALLERGEN",
      "add_to_cart SWAP_ADD_FIRST",
    ]);
    expect(await chat.cart()).toEqual({ D0001: 2 });
  });

  test("a yes with a change orders nothing; after the change and a new yes there is one order", async () => {
    const chat = await startChat();
    const first = await chat.send("one mysore dosa", [add("D0001"), preview, say("Shall I place it?")]);
    const oldId = eventOf(first.events, "order_preview").preview.confirmation_id;

    // This model tries to order first, and does the right thing only after the refusal.
    const change = await chat.send("yes but make it two", [
      place(),
      setQuantity("D0001", 2),
      preview,
      say("Now two. Shall I place it?"),
    ]);
    expect(change.tools).toEqual(["place_order USER_YES_REQUIRED", "add_to_cart ok", "preview_order ok"]);
    expect(chat.placeCallsSent()).toBe(0);
    expect(await chat.orderCount()).toBe(0);
    const newPreview: PreviewOutput = eventOf(change.events, "order_preview").preview;
    expect(newPreview.confirmation_id).not.toBe(oldId);

    await chat.send("haan", [place(), say("Placed.")]);
    const orders = await chat.orders();
    expect(orders).toHaveLength(1);
    expect(orders[0].items.map((item) => [item.dishId, item.quantity])).toEqual([["D0001", 2]]);
  });
});
