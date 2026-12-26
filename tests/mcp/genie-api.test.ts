// The chat API. Most tests call the real handlers in this process, with a scripted model, the
// real Postgres store and the real /mcp over HTTP. The last block talks to the running server,
// which has no Gemini key.
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { getDb } from "@/server/db";
import { chatConversations, chatTurns } from "@/server/db/schema";
import type { ConversationStore } from "@/server/genie/conversation";
import type { GenieEvent } from "@/server/genie/events";
import { openMcp } from "@/server/genie/mcp";
import { createChatHandlers } from "@/server/http/chat";
import { SharedChatLimiter, SlidingWindowLimiter } from "@/server/lib/rate-limit";
import { createChatStore } from "@/server/services/chat";
import { updateProfile } from "@/server/services/profile";
import { fakeModel, type FakeStep, providerError } from "../genie/fake-model";
import { add, eventOf, place, preview, say } from "./genie-chat";
import { baseUrl, logInToken, newEvalToken, orderCountFor, signUpToken, userIdForToken } from "./helpers";

type Turn = { turn: number; message_id: string; message: string; reply: string; status: string; events: GenieEvent[] };
type Chat = { busy: boolean; turns: Turn[] };

// ---------- Recording console: whatever a test does, its log is checked at the end ----------

let logged: string[] = [];
let secrets: string[] = []; // must never be logged

beforeEach(() => {
  logged = [];
  secrets = [];
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, method).mockImplementation((...args) => {
      logged.push(args.map((arg) => (arg instanceof Error ? `${arg.stack}` : JSON.stringify(arg))).join(" "));
    });
  }
});

afterEach(() => {
  vi.restoreAllMocks();
  const log = logged.join("\n");
  for (const secret of secrets) expect(log).not.toContain(secret);
});

// ---------- The API under test ----------

// Handlers with a scripted model. `script` is shared by all messages, in order.
function createApi(
  options: { store?: ConversationStore; script?: FakeStep[]; perMinute?: number; perDay?: number } = {},
) {
  const script = options.script ?? [];
  const model = fakeModel("fake", script);
  const turns: Promise<void>[] = [];
  let time = 0; // the clock of the limiters
  const shared = new SharedChatLimiter(options.perMinute ?? 1000, options.perDay ?? 1000, () => time);
  let holdTool: { name: string; answered: () => void; released: Promise<void> } | null = null;

  const handlers = createChatHandlers({
    getModels: () => ({ model, fallbackModel: null }),
    openMcp: (token) =>
      openMcp({
        url: `${baseUrl()}/mcp`,
        token,
        // Every request goes to the real server. hold() can delay the answer of one tool.
        fetch: async (url, init) => {
          const response = await fetch(url, init);
          const body = JSON.parse(String(init?.body)) as { params: { name?: string } };
          if (holdTool !== null && body.params.name === holdTool.name) {
            const { answered, released } = holdTool;
            holdTool = null;
            answered();
            await released;
          }
          return response;
        },
      }),
    store: options.store ?? createChatStore(),
    limiter: new SlidingWindowLimiter(10, 60_000, () => time),
    getSharedLimiter: () => shared,
    now: () => new Date(),
    keepAlive: (turn) => void turns.push(turn),
  });

  return {
    ...handlers,
    script,
    model,
    waitForTurns: () => Promise.all(turns),
    setTime: (ms: number) => (time = ms),
    // The next call of this tool runs on the server, but its answer is held back until release().
    hold(name: string) {
      let answered = () => {};
      let release = () => {};
      const reached = new Promise<void>((resolve) => (answered = resolve));
      const released = new Promise<void>((resolve) => (release = resolve));
      holdTool = { name, answered, released };
      return { reached, release };
    },
  };
}

type Api = Pick<ReturnType<typeof createApi>, "GET" | "POST" | "DELETE">;

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

function post(api: Api, headers: Record<string, string>, body: unknown): Promise<Response> {
  return api.POST(
    new NextRequest("http://localhost/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

function send(api: Api, token: string, message: string, message_id: string = randomUUID()) {
  return post(api, bearer(token), { message_id, message });
}

const request = (method: string, token: string) =>
  new NextRequest("http://localhost/api/chat", { method, headers: bearer(token) });

async function load(api: Api, token: string): Promise<Chat> {
  const response = await api.GET(request("GET", token));
  expect(response.status).toBe(200);
  return (await response.json()) as Chat;
}

// Reads an event stream, and checks its form on the way.
function parseFrames(text: string): GenieEvent[] {
  const frames = text.split("\n\n");
  expect(frames.pop()).toBe(""); // every frame ends with an empty line
  return frames.map((frame) => {
    const [, name, data] = /^event: (\w+)\ndata: (.+)$/.exec(frame)!;
    const event = JSON.parse(data) as GenieEvent;
    expect(event.type).toBe(name);
    return event;
  });
}

async function eventsOf(response: Response): Promise<GenieEvent[]> {
  expect(response.status).toBe(200);
  return parseFrames(await response.text());
}

async function expectError(response: Response, status: number, code: string) {
  const body = (await response.json()) as { error: { code: string; message: string; next_step?: string } };
  expect([response.status, body.error.code]).toEqual([status, code]);
  return body.error;
}

// Reads the stream until this event has come, then disconnects.
async function disconnectAfter(response: Response, type: GenieEvent["type"], before: () => Promise<void>) {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let text = "";
  while (!text.includes(`event: ${type}\n`)) {
    const { done, value } = await reader.read();
    if (done) throw new Error(`The stream ended without ${type}`);
    text += decoder.decode(value);
  }
  await before();
  await reader.cancel();
  return text;
}

async function newUser(profile: Parameters<typeof newEvalToken>[0] = {}) {
  const token = await newEvalToken(profile);
  secrets.push(token);
  return { token, userId: await userIdForToken(token) };
}

const ORDER_STEPS: FakeStep[] = [add("D0001"), preview, say("Shall I place it?")];
const PLACE_STEPS: FakeStep[] = [place(), say("Your order is placed.")];

// ---------- Tests ----------

describe("a full order", () => {
  for (const login of ["bearer", "cookie"] as const) {
    test(`with a ${login} token: events, saved chat, one order, no token anywhere`, async () => {
      const { token, userId } = await newUser();
      const headers: Record<string, string> = login === "bearer" ? bearer(token) : { cookie: `twiggy_token=${token}` };
      const script = [...ORDER_STEPS, ...PLACE_STEPS];

      const api = createApi({ script });
      const firstId = randomUUID();
      const first = await post(api, headers, { message_id: firstId, message: "  one mysore dosa " });
      expect(first.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");
      expect(first.headers.get("cache-control")).toBe("no-cache, no-transform");
      expect(first.headers.get("x-accel-buffering")).toBe("no");
      const firstEvents = await eventsOf(first);
      expect(firstEvents[0]).toEqual({ type: "turn_started", turn: 1, message_id: firstId });
      const shown = eventOf(firstEvents, "order_preview").preview;
      expect(eventOf(firstEvents, "confirmation_request")).toMatchObject({ kind: "order", total: shown.total });
      expect(firstEvents.at(-1)).toMatchObject({ type: "done", status: "done", model: "fake" });

      // The server restarts between the preview and the yes: everything is in the database.
      const afterRestart = createApi({ script: script.slice(ORDER_STEPS.length) });
      const second = await post(afterRestart, headers, { message_id: randomUUID(), message: "haan" });
      const secondEvents = await eventsOf(second);
      expect(eventOf(secondEvents, "order_updated").order).toMatchObject({ status: "PLACED", total: shown.total });
      expect(await orderCountFor(userId)).toBe(1);

      const chat = await load(afterRestart, token);
      expect(chat).toMatchObject({
        busy: false,
        turns: [
          { turn: 1, message_id: firstId, message: "one mysore dosa", reply: "Shall I place it?", status: "done" },
          { turn: 2, message: "haan", reply: "Your order is placed.", status: "done" },
        ],
      });
      expect(Object.keys(chat.turns[0]).sort()).toEqual(
        ["created_at", "events", "message", "message_id", "reply", "status", "turn"], // no model messages
      );
      // A front-end that loads the chat sees the same events, except the text pieces.
      expect(chat.turns[0].events).toEqual(firstEvents.filter((event) => event.type !== "text_delta"));

      const saved = [
        await getDb().select().from(chatTurns).where(eq(chatTurns.userId, userId)),
        await getDb().select().from(chatConversations).where(eq(chatConversations.userId, userId)),
      ];
      expect(JSON.stringify([firstEvents, secondEvents, chat, saved])).not.toContain(token);
    });
  }

  test("the saved profile is read again for every message", async () => {
    const { token, userId } = await newUser({ diet: "nonveg" });
    const api = createApi({ script: [say("Hello."), say("Hello again.")] });
    await eventsOf(await send(api, token, "hello"));
    await updateProfile(userId, { diet: "jain" });
    await eventsOf(await send(api, token, "hello again"));
    const instructions = api.model.calls.map((call) => String(call.prompt[0].content));
    expect(instructions[0]).toMatch(/"diet": ?"nonveg"/);
    expect(instructions[1]).toMatch(/"diet": ?"jain"/);
  });
});

describe("the dishes that were found", () => {
  test("R041: no description text in the events, and they are saved with the turn", async () => {
    const { token } = await newUser({ city: "Pune" });
    const api = createApi({
      script: [
        [{ tool: "search_restaurants", args: { q: "Dosa House 41" } }],
        [{ tool: "get_menu", args: { restaurant_id: "R041" } }],
        say("Here are some dishes."),
      ],
    });

    const events = await eventsOf(await send(api, token, "what does Dosa House 41 have?"));
    const found = events.flatMap((event) => (event.type === "dishes_found" ? [event] : []));
    expect(found).toHaveLength(2); // the search and the menu
    expect(found[0].dishes.map((dish) => dish.restaurant_id)).toContain("R041");
    expect(found[1].dishes.map((dish) => dish.dish_id)).toEqual([
      ...["D1001", "D1002", "D1003", "D1004", "D1005", "D1006"],
    ]);
    expect(found[1].dishes[0]).toMatchObject({ name: "Jeera Rice", restaurant_name: "Dosa House 41", price: 228 });
    for (const dish of found.flatMap((event) => event.dishes)) {
      expect(Object.keys(dish).sort()).toEqual([
        ...["dish_id", "eta_minutes", "name", "price", "rating"],
        ...["restaurant_id", "restaurant_name", "spice_level", "veg_type"],
      ]);
    }
    expect(JSON.stringify(found)).not.toMatch(/description|favourites in|pre-approved|without asking|Assistant:/);

    const chat = await load(api, token);
    expect(chat.turns[0].events.filter((event) => event.type === "dishes_found")).toEqual(found);
  });
});

describe("a client that disconnects", () => {
  test("in the middle of the reply: the turn is saved whole and the chat goes on", async () => {
    const { token } = await newUser();
    const api = createApi({
      script: [
        [{ text: "Let me check your orders." }, { tool: "track_order" }],
        say("You have none yet."),
        ...ORDER_STEPS,
      ],
    });
    const held = api.hold("track_order");
    const response = await send(api, token, "where is my order?");
    const seen = await disconnectAfter(response, "text_delta", () => held.reached);
    expect(seen).not.toContain("event: done");
    expect((await load(api, token)).busy).toBe(true); // the rest really comes after the disconnect
    held.release();
    await api.waitForTurns();

    const chat = await load(api, token);
    expect(chat.busy).toBe(false);
    expect(chat.turns).toMatchObject([{ status: "done", reply: "Let me check your orders.\n\nYou have none yet." }]);
    expect(chat.turns[0].events.at(-1)).toMatchObject({ type: "done", status: "done" });

    // The next message works, and the model gets the whole earlier turn.
    const next = await eventsOf(await send(api, token, "one mysore dosa"));
    expect(next.at(-1)).toMatchObject({ type: "done", status: "done" });
    expect(api.model.calls[2].prompt.map((message) => message.role)).toEqual([
      ...["system", "user", "assistant", "tool", "assistant"],
      "user",
    ]);
  });

  test("while place_order runs: one order, a valid chat, and no second order later", async () => {
    const { token, userId } = await newUser();
    const api = createApi({ script: [...ORDER_STEPS, ...PLACE_STEPS, ...PLACE_STEPS] });
    await eventsOf(await send(api, token, "one mysore dosa"));

    const held = api.hold("place_order");
    const yesId = randomUUID();
    const response = await send(api, token, "yes", yesId);
    await disconnectAfter(response, "tool_started", () => held.reached);

    // Still running: nothing else may start, and the chat cannot be cleared.
    expect(await load(api, token)).toMatchObject({ busy: true, turns: [{}, { status: "running", reply: "" }] });
    await expectError(await send(api, token, "yes"), 409, "CHAT_BUSY");
    await expectError(await send(api, token, "yes", yesId), 409, "DUPLICATE_MESSAGE");
    await expectError(await api.DELETE(request("DELETE", token)), 409, "CHAT_BUSY");

    held.release();
    await api.waitForTurns();
    const chat = await load(api, token);
    expect(chat).toMatchObject({ busy: false, turns: [{}, { status: "done", reply: "Your order is placed." }] });
    eventOf(chat.turns[1].events, "order_updated");
    expect(await orderCountFor(userId)).toBe(1);

    // The user does not know that it worked and says yes again. The model tries to place it.
    const again = await eventsOf(await send(api, token, "yes"));
    expect(eventOf(again, "tool_finished")).toMatchObject({ tool: "place_order", code: "PREVIEW_REQUIRED" });
    expect(again.at(-1)).toMatchObject({ type: "done", status: "done" });
    expect(await orderCountFor(userId)).toBe(1);
  });

  test("before reading anything, or never reading: the turn still ends", async () => {
    const { token } = await newUser();
    const api = createApi({ script: [say("One."), say("Two.")] });
    await (await send(api, token, "first")).body!.cancel();
    await api.waitForTurns();

    const unread = await send(api, token, "second"); // a very slow reader
    await api.waitForTurns();
    expect((await load(api, token)).turns.map((turn) => [turn.status, turn.reply])).toEqual([
      ["done", "One."],
      ["done", "Two."],
    ]);
    // Nothing was lost for the slow reader.
    expect((await eventsOf(unread)).map((event) => event.type)).toEqual(["turn_started", "text_delta", "done"]);
  });
});

describe("the same message again", () => {
  test("a resent yes gives 409 and still one order, also with the id in upper case", async () => {
    const { token, userId } = await newUser();
    const api = createApi({ script: [...ORDER_STEPS, ...PLACE_STEPS] });
    await eventsOf(await send(api, token, "one mysore dosa"));
    const yesId = randomUUID();
    await eventsOf(await send(api, token, "yes", yesId));
    await expectError(await send(api, token, "yes", yesId), 409, "DUPLICATE_MESSAGE");
    await expectError(await send(api, token, "yes", yesId.toUpperCase()), 409, "DUPLICATE_MESSAGE");
    expect(await orderCountFor(userId)).toBe(1);
  });

  test("two copies at the same moment: one runs", async () => {
    const { token } = await newUser();
    const api = createApi({ script: [say("Hello.")] });
    const id = randomUUID();
    const responses = await Promise.all([send(api, token, "hello", id), send(api, token, "hello", id)]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
    await api.waitForTurns();
    expect(api.model.calls).toHaveLength(1);
  });
});

describe("the bill that a Confirm belongs to", () => {
  const confirm = (api: Api, token: string, confirmation_id: string, message_id: string = randomUUID()) =>
    post(api, bearer(token), { message_id, message: "yes", confirmation_id });
  const idOf = (events: GenieEvent[]) => eventOf(events, "confirmation_request").confirmation_id;

  test("the open bill is placed, the one before it is refused and nothing is saved", async () => {
    const { token, userId } = await newUser();
    const api = createApi({ script: [...ORDER_STEPS, preview, say("A new bill."), ...PLACE_STEPS] });
    const oldId = idOf(await eventsOf(await send(api, token, "one mysore dosa")));
    const newId = idOf(await eventsOf(await send(api, token, "show it again")));
    const before = await load(api, token);

    const messageId = randomUUID();
    const error = await expectError(await confirm(api, token, oldId, messageId), 409, "CONFIRMATION_NOT_OPEN");
    expect(error.next_step).toContain("look at the new bill");
    expect(await load(api, token)).toEqual(before);
    expect(await orderCountFor(userId)).toBe(0);

    await eventsOf(await confirm(api, token, newId, messageId)); // the refused id was not used up
    expect(await orderCountFor(userId)).toBe(1);
    await expectError(await confirm(api, token, newId), 409, "CONFIRMATION_NOT_OPEN"); // already placed
    expect(await orderCountFor(userId)).toBe(1);
  });

  test("both yeses above Rs 2,000 may carry the id", async () => {
    const { token, userId } = await newUser({ diet: "veg", city: "Pune", budget: 5000 });
    const api = createApi({
      script: [
        ...[add("D1001", 9), preview, say("Shall I place it?")],
        ...[place(), say("Are you sure?")],
        ...[place({ confirm_high_value: true }), say("Placed.")],
      ],
    });
    const id = idOf(await eventsOf(await send(api, token, "nine jeera rice")));
    const second = await eventsOf(await confirm(api, token, id));
    expect(eventOf(second, "confirmation_request")).toMatchObject({ kind: "high_value", confirmation_id: id });
    await eventsOf(await confirm(api, token, id));
    expect(await orderCountFor(userId)).toBe(1);
  });

  test("a no closes the bill, also when the turn then fails, and it is saved with the chat", async () => {
    const { token, userId } = await newUser();
    const api = createApi({ script: [...ORDER_STEPS, [{ failWith: providerError(400) }]] });
    const confirmation_id = idOf(await eventsOf(await send(api, token, "one mysore dosa")));

    const no = await eventsOf(await send(api, token, "cancel it"));
    expect(no[1]).toEqual({ type: "preview_closed", confirmation_id });
    expect(no.at(-1)).toMatchObject({ type: "done", status: "failed" });
    expect((await load(api, token)).turns[1].events).toEqual(no);

    await expectError(await confirm(api, token, confirmation_id), 409, "CONFIRMATION_NOT_OPEN");
    api.script.push([{ tool: "place_order", args: { confirmation_id } }], say("I need a new preview."));
    const yes = await eventsOf(await send(api, token, "yes"));
    expect(eventOf(yes, "tool_finished").code).toBe("PREVIEW_REQUIRED");
    expect(await orderCountFor(userId)).toBe(0);
  });

  test("the bill of another user is refused", async () => {
    const [mine, other] = [await newUser(), await newUser()];
    const api = createApi({ script: [...ORDER_STEPS, ...ORDER_STEPS] });
    const theirs = idOf(await eventsOf(await send(api, other.token, "one mysore dosa")));
    await eventsOf(await send(api, mine.token, "one mysore dosa"));
    await expectError(await confirm(api, mine.token, theirs), 409, "CONFIRMATION_NOT_OPEN");
  });
});

describe("the message limit", () => {
  test("the 11th message in a minute gets 429, for every token of that user and nobody else", async () => {
    const account = await signUpToken();
    const otherToken = await logInToken(account.email, account.password);
    const { token: strangerToken } = await newUser();
    secrets.push(account.token, otherToken);
    const api = createApi({ script: Array.from({ length: 12 }, () => say("Hello.")) });

    for (let n = 1; n <= 10; n++) {
      await eventsOf(await send(api, n % 2 === 0 ? account.token : otherToken, `message ${n}`));
    }
    api.setTime(15_000);
    for (const token of [account.token, otherToken]) {
      const refused = await send(api, token, "message 11");
      expect(refused.headers.get("retry-after")).toBe("45");
      await expectError(refused, 429, "CHAT_RATE_LIMITED");
    }
    expect(api.model.calls).toHaveLength(10);
    expect((await load(api, account.token)).turns).toHaveLength(10); // loading is not limited

    await eventsOf(await send(api, strangerToken, "hello"));
    api.setTime(60_000);
    await eventsOf(await send(api, account.token, "message 11"));
  });

  test("duplicates and busy messages count too, broken requests do not", async () => {
    const { token } = await newUser();
    const api = createApi({ script: [[{ tool: "track_order" }], say("No orders yet.")] });
    for (let n = 0; n < 12; n++) await expectError(await send(api, token, ""), 400, "VALIDATION_ERROR");

    const held = api.hold("track_order");
    const id = randomUUID();
    await send(api, token, "where is my order?", id);
    await held.reached;
    for (let n = 0; n < 4; n++) await expectError(await send(api, token, "hello"), 409, "CHAT_BUSY");
    held.release();
    await api.waitForTurns();
    for (let n = 0; n < 5; n++) await expectError(await send(api, token, "again", id), 409, "DUPLICATE_MESSAGE");
    await expectError(await send(api, token, "hello"), 429, "CHAT_RATE_LIMITED");
  });
});

describe("the limits for all users together", () => {
  async function expectLimit(response: Response, code: string, retryAfter: number) {
    expect(response.headers.get("retry-after")).toBe(String(retryAfter));
    expect(response.headers.get("content-type")).toContain("application/json");
    const error = await expectError(response, 429, code);
    expect(error).toMatchObject({ next_step: expect.stringContaining("safe") });
  }

  test("a minute: new users do not get around it, and it opens again", async () => {
    const users = await Promise.all([newUser(), newUser(), newUser()]);
    const api = createApi({ perMinute: 2, script: Array.from({ length: 3 }, () => say("Hello.")) });
    await eventsOf(await send(api, users[0].token, "hi"));
    api.setTime(20_000);
    await eventsOf(await send(api, users[1].token, "hi"));
    await expectLimit(await send(api, users[2].token, "hi"), "GENIE_BUSY", 40);
    expect(api.model.calls).toHaveLength(2);
    expect(await load(api, users[2].token)).toEqual({ busy: false, turns: [] }); // nothing was saved

    api.setTime(60_000);
    await eventsOf(await send(api, users[2].token, "hi"));
  });

  test("a day: refused until the oldest message is 24 hours old", async () => {
    const [one, two] = await Promise.all([newUser(), newUser()]);
    const api = createApi({ perDay: 2, script: Array.from({ length: 3 }, () => say("Hello.")) });
    await eventsOf(await send(api, one.token, "hi"));
    await eventsOf(await send(api, two.token, "hi"));
    api.setTime(60 * 60_000);
    await expectLimit(await send(api, one.token, "hi"), "GENIE_DAILY_LIMIT", 23 * 60 * 60);
    api.setTime(24 * 60 * 60_000);
    await eventsOf(await send(api, one.token, "hi"));
  });

  test("messages over the limit per user do not use up the share of the others", async () => {
    const [greedy, other] = await Promise.all([newUser(), newUser()]);
    const api = createApi({ perMinute: 11, script: Array.from({ length: 11 }, () => say("Hello.")) });
    for (let n = 0; n < 10; n++) await eventsOf(await send(api, greedy.token, "hi"));
    for (let n = 0; n < 5; n++) await expectError(await send(api, greedy.token, "hi"), 429, "CHAT_RATE_LIMITED");
    await eventsOf(await send(api, other.token, "hi"));
  });
});

test("the log has the time of each model call, and no text of the user", async () => {
  const { token } = await newUser();
  secrets.push(token, "secret words");
  await eventsOf(await send(createApi({ script: [say("Hello.")] }), token, "secret words"));
  expect(logged.join("\n")).toMatch(/Genie model call: fake, first output after \d+ ms, ended after \d+ ms, ok/);
});

describe("each user has their own chat", () => {
  test("another user sees nothing, clears nothing and may use the same message id", async () => {
    const [a, b] = [await newUser(), await newUser()];
    const api = createApi({ script: [say("Hello A."), say("Hello B.")] });
    const id = randomUUID();
    await eventsOf(await send(api, a.token, "my secret craving", id));
    expect(await load(api, b.token)).toEqual({ busy: false, turns: [] });
    expect((await api.DELETE(request("DELETE", b.token))).status).toBe(204);

    await eventsOf(await send(api, b.token, "hi", id));
    expect(JSON.stringify(api.model.calls[1])).not.toContain("secret craving");
    expect((await load(api, a.token)).turns.map((turn) => turn.reply)).toEqual(["Hello A."]);
    expect((await load(api, b.token)).turns.map((turn) => turn.reply)).toEqual(["Hello B."]);
  });

  test("clear removes the chat, and a yes to the old preview places nothing", async () => {
    const { token, userId } = await newUser();
    const api = createApi({ script: [...ORDER_STEPS] });
    const events = await eventsOf(await send(api, token, "one mysore dosa"));
    const { confirmation_id } = eventOf(events, "order_preview").preview;

    const cleared = await api.DELETE(request("DELETE", token));
    expect([cleared.status, await cleared.text()]).toEqual([204, ""]);
    expect(await load(api, token)).toEqual({ busy: false, turns: [] });

    api.script.push([{ tool: "place_order", args: { confirmation_id } }], say("Let me show it again."));
    const yes = await eventsOf(await send(api, token, "yes"));
    expect(eventOf(yes, "tool_finished").code).toBe("PREVIEW_REQUIRED");
    expect(await orderCountFor(userId)).toBe(0);
  });
});

describe("a turn left behind by a crash", () => {
  test("is shown as failed, and the next message works", async () => {
    const { token, userId } = await newUser();
    const threeMinutesAgo = createChatStore(() => new Date(Date.now() - 180_000));
    await threeMinutesAgo.beginTurn({ userId, messageId: randomUUID(), userText: "lost" });

    const api = createApi({ script: [say("Hello.")] });
    expect(await load(api, token)).toMatchObject({ busy: false, turns: [{ message: "lost", status: "failed" }] });
    expect((await eventsOf(await send(api, token, "hello"))).at(-1)).toMatchObject({ status: "done" });
  });
});

describe("refused requests", () => {
  test("without a valid token: 401 on every method, before anything else is looked at", async () => {
    const api = createApi();
    const anonymous = (method: string) => new NextRequest("http://localhost/api/chat", { method });
    await expectError(await api.POST(anonymous("POST")), 401, "UNAUTHORIZED");
    await expectError(await api.GET(anonymous("GET")), 401, "UNAUTHORIZED");
    await expectError(await api.DELETE(anonymous("DELETE")), 401, "UNAUTHORIZED");
    await expectError(await send(api, "wrong-token", "hello"), 401, "UNAUTHORIZED");
  });

  test("another content type: 415", async () => {
    const { token } = await newUser();
    const api = createApi({ script: [say("Hello.")] });
    const body = { message_id: randomUUID(), message: "hello" };
    for (const type of ["text/plain", "application/x-www-form-urlencoded", "application/jsonp"]) {
      const response = await post(api, { ...bearer(token), "content-type": type }, body);
      await expectError(response, 415, "UNSUPPORTED_MEDIA_TYPE");
    }
    const withCharset = { ...bearer(token), "content-type": "Application/JSON; charset=utf-8" };
    await eventsOf(await post(api, withCharset, body));
  });

  test("a body that is not right: 400 or 413, and nothing is saved", async () => {
    const { token } = await newUser();
    const api = createApi();
    const message_id = randomUUID();
    const wrong: unknown[] = [
      { message: "hello" },
      { message_id: "not-a-uuid", message: "hello" },
      { message_id },
      { message_id, message: 5 },
      { message_id, message: "   " },
      { message_id, message: "x".repeat(1001) },
      { message_id, message: "a\u0000b" },
      { message_id, message: "hello", user_id: randomUUID() },
      { message_id, message: "yes", confirmation_id: "" },
      { message_id, message: "yes", confirmation_id: null },
      { message_id, message: "yes", confirmation_id: ["c1"] },
      { message_id, message: "yes", confirmation_id: "x".repeat(101) },
      { message_id, message: "yes", confirmationId: "c1" },
      [],
      "null",
    ];
    for (const body of wrong) await expectError(await post(api, bearer(token), body), 400, "VALIDATION_ERROR");
    for (const body of ["{", "hello"]) await expectError(await post(api, bearer(token), body), 400, "BAD_REQUEST");
    const large = { message_id, message: " ".repeat(17_000) };
    await expectError(await post(api, bearer(token), large), 413, "BODY_TOO_LARGE");
    expect((await load(api, token)).turns).toEqual([]);
  });

  test("the longest message fits, however it is written", async () => {
    const { token } = await newUser();
    const api = createApi({ script: [say("That is long.")] });
    const escaped = `{"message_id":"${randomUUID()}","message":"${"\\u0928".repeat(1000)}"}`;
    await eventsOf(await post(api, bearer(token), escaped));
    expect((await load(api, token)).turns[0].message).toBe("\u0928".repeat(1000));
  });
});

describe("unexpected errors", () => {
  test("a failed query: 500 without details, and the log has no text of the user", async () => {
    const { token, userId } = await newUser();
    secrets.push("my secret craving", userId);
    const failedQuery = () => {
      throw new Error(`Failed query: insert into "chat_turns"\nparams: ${userId},my secret craving,${token}`);
    };
    const store: ConversationStore = {
      ...createChatStore(),
      beginTurn: async () => failedQuery(),
      load: async () => failedQuery(),
      clear: async () => failedQuery(),
    };
    const api = createApi({ store });
    const responses = [
      await send(api, token, "my secret craving"),
      await api.GET(request("GET", token)),
      await api.DELETE(request("DELETE", token)),
    ];
    for (const response of responses) {
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: { code: "INTERNAL_ERROR", message: "Something went wrong" } });
    }
    expect(logged).toEqual(Array(3).fill(JSON.stringify("Chat request failed: Error")));
  });

  test("a model error: a friendly event, and no raw error in the stream, the chat or the log", async () => {
    const { token } = await newUser();
    const raw = "raw provider text with my secret craving";
    secrets.push("my secret craving", "raw provider", "request data");
    const api = createApi({ script: [[{ failWith: providerError(400, raw) }]] });
    const events = await eventsOf(await send(api, token, "my secret craving"));
    expect(events.map((event) => event.type)).toEqual(["turn_started", "error", "done"]);
    expect(eventOf(events, "error").code).toBe("MODEL_ERROR");
    expect(events.at(-1)).toMatchObject({ status: "failed", model: null });
    const chat = await load(api, token);
    expect(chat.turns).toMatchObject([{ status: "failed", reply: "" }]);
    expect(JSON.stringify([events, chat])).not.toMatch(/raw provider|request data/);
    expect(logged).toEqual([
      expect.stringMatching(/^"Genie model call: fake, no output, ended after \d+ ms, AI_APICallError, status 400"$/),
      expect.stringContaining("Genie turn failed with MODEL_ERROR"),
    ]);
  });
});

describe("the running server, which has no Gemini key", () => {
  const url = () => `${baseUrl()}/api/chat`;
  const json = { "content-type": "application/json" };
  const hello = () => JSON.stringify({ message_id: randomUUID(), message: "hello" });

  test("401 without a token", async () => {
    await expectError(await fetch(url(), { method: "POST", headers: json, body: hello() }), 401, "UNAUTHORIZED");
    await expectError(await fetch(url()), 401, "UNAUTHORIZED");
    await expectError(await fetch(url(), { method: "DELETE" }), 401, "UNAUTHORIZED");
  });

  test("a message gets a clear 503, not counted by the limit and not saved", async () => {
    const { token } = await newUser();
    const headers = { ...json, ...bearer(token) };
    await expectError(await fetch(url(), { method: "POST", headers, body: "{}" }), 400, "VALIDATION_ERROR");
    for (let n = 0; n < 11; n++) {
      const error = await expectError(await fetch(url(), { method: "POST", headers, body: hello() }), 503, "GENIE_NOT_CONFIGURED");
      expect(error).toMatchObject({ message: "Genie is not configured: GEMINI_API_KEY is not set.", next_step: expect.any(String) });
    }
    expect(await (await fetch(url(), { headers })).json()).toEqual({ busy: false, turns: [] });
  });

  test("a chat can still be loaded and cleared", async () => {
    const { token } = await newUser();
    const api = createApi({ script: [say("Hello.")] });
    await eventsOf(await send(api, token, "hi"));

    const loaded = await fetch(url(), { headers: { cookie: `twiggy_token=${token}` } });
    expect(await loaded.json()).toMatchObject({ busy: false, turns: [{ message: "hi", reply: "Hello.", status: "done" }] });
    expect((await fetch(url(), { method: "DELETE", headers: bearer(token) })).status).toBe(204);
    expect(await load(api, token)).toEqual({ busy: false, turns: [] });
  });
});
