import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, networkError } from "@/client/api";
import { createPause, newMessage, POLL_MS, sendMessage, type SendDeps, waitUntilIdle } from "@/client/chat/send";
import type { Conversation } from "@/client/chat/types";
import { done, NORMAL_ORDER, savedTurn, streamOf, text, toSse, YES_PLACED } from "./chat-fixtures";

const message = { messageId: "m1", text: "One masala dosa please" };
const received: Conversation = { busy: false, turns: [savedTurn("m1", message.text, NORMAL_ORDER)] };
const notReceived: Conversation = { busy: false, turns: [savedTurn("m0", "hello", YES_PLACED)] };
const busy: Conversation = { busy: true, turns: [] };

const goTo = vi.fn();
beforeEach(() => {
  vi.stubGlobal("window", { location: { pathname: "/chat", search: "", assign: goTo } });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.resetAllMocks();
});

function setup(answer: () => Promise<Response>) {
  const controller = new AbortController();
  const deps = {
    fetch: vi.fn<typeof fetch>(answer),
    load: vi.fn<SendDeps["load"]>().mockResolvedValue(received),
    wait: vi.fn<SendDeps["wait"]>().mockResolvedValue(undefined),
    signal: controller.signal,
    onEvent: vi.fn<SendDeps["onEvent"]>(),
    onConnectionLost: vi.fn<SendDeps["onConnectionLost"]>(),
    onCheck: vi.fn<SendDeps["onCheck"]>(),
  };
  return { deps, controller };
}

const stream = (bytes: Uint8Array, breaks = false) => async () => new Response(streamOf([bytes], breaks));
const refusal = (status: number, code: string, headers = {}) => async () =>
  Response.json({ error: { code, message: "words" } }, { status, headers });

describe("a stream that ends properly", () => {
  it("passes every event on and never looks or sends again", async () => {
    const { deps } = setup(stream(toSse(NORMAL_ORDER)));
    expect(await sendMessage(message, deps)).toEqual({ kind: "done" });
    expect(deps.onEvent.mock.calls.map(([event]) => event)).toEqual(NORMAL_ORDER);
    expect(deps.load).not.toHaveBeenCalled();
    expect(deps.fetch).toHaveBeenCalledExactlyOnceWith(
      "/api/chat",
      expect.objectContaining({ method: "POST", body: '{"message_id":"m1","message":"One masala dosa please"}' }),
    );
  });

  it("does not mind a connection that breaks after done", async () => {
    const { deps } = setup(stream(toSse([text("hi"), done()]), true));
    expect(await sendMessage(message, deps)).toEqual({ kind: "done" });
  });

  it("calls fetch in the way browsers accept", async () => {
    const { deps } = setup(stream(toSse([done()])));
    deps.fetch.mockImplementation(async function (this: unknown) {
      if (this !== undefined) throw new TypeError("Illegal invocation");
      return new Response(streamOf([toSse([done()])]));
    });
    expect(await sendMessage(message, deps)).toEqual({ kind: "done" });
  });
});

// In all of these the server may have received the message.
describe("an unclear end", () => {
  const cases: [string, () => Promise<Response>][] = [
    ["a stream without done", stream(toSse([text("hi")]))],
    ["a stream that breaks", stream(toSse([text("hi")]), true)],
    ["a stream that cannot be read", stream(new TextEncoder().encode("data: {\n\n"))],
    ["an empty answer", async () => new Response(null)],
    ["a network error", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["a server error", refusal(500, "INTERNAL_ERROR")],
    ["an error page of a proxy", async () => new Response("<h1>Bad gateway</h1>", { status: 502 })],
  ];

  it.each(cases)("%s: looks what happened and sends nothing", async (_name, answer) => {
    const { deps } = setup(answer);
    deps.load.mockResolvedValueOnce(busy).mockRejectedValueOnce(networkError()).mockResolvedValueOnce(received);
    expect(await sendMessage(message, deps)).toEqual({ kind: "loaded", conversation: received });
    expect(deps.onConnectionLost).toHaveBeenCalledOnce();
    expect(deps.onCheck.mock.calls).toEqual([[true], [false], [true]]);
    expect(deps.wait.mock.calls).toEqual([[POLL_MS], [POLL_MS]]);
    expect(deps.fetch).toHaveBeenCalledOnce();
  });

  it.each(cases)("%s: says so when the message was not received", async (_name, answer) => {
    const { deps } = setup(answer);
    deps.load.mockResolvedValue(notReceived);
    expect(await sendMessage(message, deps)).toEqual({ kind: "not_received", conversation: notReceived });
    expect(deps.fetch).toHaveBeenCalledOnce();
  });

  it("keeps the same id when the user presses Send again", async () => {
    const { deps } = setup(() => Promise.reject(new TypeError("Failed to fetch")));
    deps.load.mockResolvedValue(notReceived);
    await sendMessage(message, deps);
    await sendMessage(message, deps);
    const ids = deps.fetch.mock.calls.map(([, options]) => JSON.parse(String(options?.body)).message_id);
    expect(ids).toEqual(["m1", "m1"]);
  });
});

describe("a refusal", () => {
  it("DUPLICATE_MESSAGE shows the saved chat when the reply is finished", async () => {
    const { deps } = setup(refusal(409, "DUPLICATE_MESSAGE"));
    deps.load.mockResolvedValueOnce(busy);
    expect(await sendMessage(message, deps)).toEqual({ kind: "loaded", conversation: received });
    expect(deps.fetch).toHaveBeenCalledOnce();
  });

  it("CHAT_BUSY waits until the chat is free, and leaves sending to the user", async () => {
    const { deps } = setup(refusal(409, "CHAT_BUSY"));
    deps.load.mockResolvedValueOnce(busy).mockResolvedValueOnce(busy).mockResolvedValueOnce(notReceived);
    const result = await sendMessage(message, deps);
    expect(result).toMatchObject({ kind: "busy", error: { code: "CHAT_BUSY" }, conversation: notReceived });
    expect(deps.fetch).toHaveBeenCalledOnce();
  });

  it.each([
    [429, "CHAT_RATE_LIMITED"],
    [429, "GENIE_BUSY"],
    [429, "GENIE_DAILY_LIMIT"],
    [503, "GENIE_NOT_CONFIGURED"],
    [400, "VALIDATION_ERROR"],
    [413, "BODY_TOO_LARGE"],
  ])("%i %s is given back at once", async (status, code) => {
    const { deps } = setup(refusal(status, code, { "Retry-After": "42" }));
    const result = await sendMessage(message, deps);
    expect(result).toMatchObject({ kind: "refused", error: { status, code, retryAfterSeconds: 42 } });
    expect(deps.load).not.toHaveBeenCalled();
    expect(deps.fetch).toHaveBeenCalledOnce();
  });

  it("401 goes to log in, with the way back to the chat", async () => {
    const { deps } = setup(refusal(401, "UNAUTHORIZED"));
    expect(await sendMessage(message, deps)).toEqual({ kind: "stopped" });
    expect(goTo).toHaveBeenCalledExactlyOnceWith("/login?next=%2Fchat");
  });
});

describe("the end of the wait", () => {
  it("comes when the user leaves the screen", async () => {
    const { deps, controller } = setup(() => Promise.reject(new TypeError("Failed to fetch")));
    deps.load.mockResolvedValue(busy);
    deps.wait.mockImplementation(async () => controller.abort());
    expect(await sendMessage(message, deps)).toEqual({ kind: "stopped" });
    expect(deps.load).toHaveBeenCalledOnce();
  });

  it("is quiet when the user leaves during the reply", async () => {
    const { deps, controller } = setup(async () => {
      controller.abort();
      throw new DOMException("stopped", "AbortError");
    });
    expect(await sendMessage(message, deps)).toEqual({ kind: "stopped" });
    expect(deps.onConnectionLost).not.toHaveBeenCalled();
    expect(deps.load).not.toHaveBeenCalled();
  });

  it("comes when the user was logged out", async () => {
    const { deps } = setup(stream(toSse([done()])));
    deps.load.mockRejectedValue(new ApiError(401, "UNAUTHORIZED", "words"));
    expect(await waitUntilIdle(deps)).toBeNull();
    expect(deps.load).toHaveBeenCalledOnce();
  });
});

describe("newMessage", () => {
  it("has its own id each time, and trimmed text like the server saves it", () => {
    const [first, second] = [newMessage(" yes\n"), newMessage("yes")];
    expect(first.text).toBe("yes");
    expect(first.messageId).toMatch(/^[0-9a-f-]{36}$/);
    expect(first.messageId).not.toBe(second.messageId);
  });
});

describe("createPause", () => {
  it("waits, or ends early with skip", async () => {
    vi.useFakeTimers();
    const pause = createPause();
    pause.skip(); // nothing to skip yet

    const finished = vi.fn();
    void pause.wait(2_000).then(finished);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(finished).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(finished).toHaveBeenCalledOnce();

    void pause.wait(2_000).then(finished);
    pause.skip();
    await vi.advanceTimersByTimeAsync(0);
    expect(finished).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });
});
