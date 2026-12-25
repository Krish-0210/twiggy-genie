import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPoller, POLL_INTERVAL_MS, POLL_TIMEOUT_MS } from "@/client/orders/polling";
import { isFinished } from "@/client/orders/stages";
import type { OrderStatus } from "@/server/domain/constants";

type Order = { status: OrderStatus };

const placed: Order = { status: "PLACED" };
const delivered: Order = { status: "DELIVERED" };

function setup() {
  const page = { hidden: false };
  const load = vi.fn<(signal: AbortSignal) => Promise<Order>>(async () => placed);
  const onData = vi.fn();
  const onError = vi.fn();
  const poller = createPoller<Order>({ load, isDone: isFinished, onData, onError, isHidden: () => page.hidden });
  return { page, load, onData, onError, poller };
}

// A request that answers only when the test says so.
function later() {
  let answer!: (order: Order) => void;
  const promise = new Promise<Order>((resolve) => (answer = resolve));
  return { promise, answer };
}

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("order polling", () => {
  it("asks at once and then every 10 seconds", async () => {
    const { poller, load } = setup();
    poller.start(placed);
    await pass(0);
    expect(load).toHaveBeenCalledTimes(1);
    await pass(POLL_INTERVAL_MS - 1);
    expect(load).toHaveBeenCalledTimes(1);
    await pass(1);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it.each(["DELIVERED", "CANCELLED"] as const)("never asks about a %s order", async (status) => {
    const { poller, load, page } = setup();
    poller.start({ status });
    poller.visibilityChanged();
    page.hidden = true;
    poller.visibilityChanged();
    page.hidden = false;
    poller.visibilityChanged();
    poller.refresh();
    await pass(10 * POLL_INTERVAL_MS);
    expect(load).not.toHaveBeenCalled();
  });

  it("stops after the answer that says delivered", async () => {
    const { poller, load, onData } = setup();
    load.mockResolvedValueOnce(placed).mockResolvedValue(delivered);
    poller.start(placed);
    await pass(10 * POLL_INTERVAL_MS);
    expect(load).toHaveBeenCalledTimes(2);
    expect(onData).toHaveBeenLastCalledWith(delivered);
  });

  it("has only one request on its way at a time", async () => {
    const { poller, load, page } = setup();
    load.mockReturnValue(later().promise);
    poller.start(placed);
    poller.visibilityChanged();
    page.hidden = true;
    poller.visibilityChanged();
    page.hidden = false;
    poller.visibilityChanged();
    await pass(POLL_INTERVAL_MS);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("pauses in a hidden tab and asks again as soon as it is seen", async () => {
    const { poller, load, page } = setup();
    poller.start(placed);
    await pass(0);
    page.hidden = true;
    poller.visibilityChanged();
    await pass(10 * POLL_INTERVAL_MS);
    expect(load).toHaveBeenCalledTimes(1);
    page.hidden = false;
    poller.visibilityChanged();
    await pass(0);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("waits to start when the tab is hidden from the beginning", async () => {
    const { poller, load, page } = setup();
    page.hidden = true;
    poller.start(placed);
    await pass(10 * POLL_INTERVAL_MS);
    expect(load).not.toHaveBeenCalled();
  });

  it("goes on after a failed request", async () => {
    const { poller, load, onData, onError } = setup();
    load.mockRejectedValueOnce(new Error("no network"));
    poller.start(placed);
    await pass(0);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onData).not.toHaveBeenCalled();
    await pass(POLL_INTERVAL_MS);
    expect(onData).toHaveBeenCalledWith(placed);
  });

  it("gives up a request that never answers", async () => {
    const { poller, load, onError } = setup();
    load.mockImplementationOnce(
      (signal) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted")))),
    );
    poller.start(placed);
    await pass(POLL_TIMEOUT_MS);
    expect(onError).toHaveBeenCalledTimes(1);
    await pass(POLL_INTERVAL_MS);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("ignores an old answer that arrives after a cancel", async () => {
    const { poller, load, onData } = setup();
    const old = later();
    load.mockReturnValue(old.promise);
    poller.start(placed);
    poller.replace({ status: "CANCELLED" });
    old.answer(placed);
    await pass(10 * POLL_INTERVAL_MS);
    expect(onData.mock.calls).toEqual([[{ status: "CANCELLED" }]]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("does nothing after stop", async () => {
    const { poller, load, onData } = setup();
    const answer = later();
    load.mockReturnValue(answer.promise);
    poller.start(placed);
    poller.stop();
    answer.answer(placed);
    poller.visibilityChanged();
    await pass(10 * POLL_INTERVAL_MS);
    expect(load).toHaveBeenCalledTimes(1);
    expect(onData).not.toHaveBeenCalled();
  });
});
