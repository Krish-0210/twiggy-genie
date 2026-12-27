// The stream of one order, with a fake clock and a fake lookup. The route is in tests/integration.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OrderStatus } from "@/server/domain/constants";
import { CHECK_EVERY_MS, closeAllOrderStreams, MAX_OPEN_MS, streamOrder } from "@/server/http/order-events";
import type { OrderJson } from "@/server/services/orders";

const order = (status: OrderStatus) => ({ order_id: "order-1", status }) as OrderJson;

function open(first: OrderStatus = "PLACED") {
  const load = vi.fn<() => Promise<OrderJson | null>>(async () => order(first));
  const reader = streamOrder({ userId: "user-1", first: order(first), load, checkEveryMs: CHECK_EVERY_MS }).getReader();
  const seen: string[] = []; // the statuses, "comment" and "end"
  const reading = (async () => {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return void seen.push("end");
      const text = new TextDecoder().decode(value);
      seen.push(text.startsWith(":") ? "comment" : /"status":"(\w+)"/.exec(text)![1]);
    }
  })();
  return { load, reader, seen, reading };
}

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  closeAllOrderStreams();
  expect(vi.getTimerCount()).toBe(0); // no stream of any test leaves a timer behind
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the stream of an order", () => {
  it("sends the first state at once, and later only a changed one", async () => {
    const { load, seen } = open();
    await pass(0);
    expect(seen).toEqual(["PLACED"]);
    await pass(CHECK_EVERY_MS - 1);
    expect(load).not.toHaveBeenCalled();
    await pass(1);
    expect(seen).toEqual(["PLACED", "comment"]);
    load.mockResolvedValue(order("ACCEPTED"));
    await pass(2 * CHECK_EVERY_MS);
    expect(seen).toEqual(["PLACED", "comment", "ACCEPTED", "comment"]);
  });

  it.each(["DELIVERED", "CANCELLED"] as const)("sends %s, closes and looks no more", async (last) => {
    const { load, seen } = open();
    load.mockResolvedValue(order(last));
    await pass(CHECK_EVERY_MS);
    expect(seen).toEqual(["PLACED", last, "end"]);
    expect(vi.getTimerCount()).toBe(0);
    await pass(5 * CHECK_EVERY_MS);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("of a finished order is one state and the end", async () => {
    const { seen } = open("DELIVERED");
    await pass(0);
    expect(seen).toEqual(["DELIVERED", "end"]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops its timers when the browser disconnects, also during a lookup", async () => {
    const { load, reader } = open();
    let answer!: (found: OrderJson) => void;
    load.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await pass(CHECK_EVERY_MS); // the lookup is running
    await reader.cancel();
    expect(vi.getTimerCount()).toBe(0);
    answer(order("ACCEPTED"));
    await pass(5 * CHECK_EVERY_MS);
    expect(load).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("ends after 10 minutes, after a log out and when the server stops", async () => {
    const long = open();
    await pass(MAX_OPEN_MS - 1);
    expect(long.seen).not.toContain("end");
    await pass(1);
    expect(long.seen.at(-1)).toBe("end");

    const loggedOut = open();
    loggedOut.load.mockResolvedValue(null);
    await pass(CHECK_EVERY_MS);
    expect(loggedOut.seen).toEqual(["PLACED", "end"]);

    const stopped = open();
    closeAllOrderStreams();
    await pass(0);
    expect(stopped.seen).toEqual(["PLACED", "end"]);
  });

  it("ends when a lookup fails, and logs only the kind of error", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { load, seen } = open();
    load.mockRejectedValue(new Error("a secret value"));
    await pass(CHECK_EVERY_MS);
    expect(seen).toEqual(["PLACED", "end"]);
    expect(log.mock.calls).toEqual([["An order stream broke off: Error"]]);
  });
});
