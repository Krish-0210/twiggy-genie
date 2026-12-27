// Which order the chat follows, what its cards show, and the one EventSource behind it.
import { describe, expect, it, vi } from "vitest";
import { currentOrders, followOrder, orderToFollow } from "@/client/chat/live-orders";
import { newTurn } from "@/client/chat/turns";
import type { OrderOutput, Turn } from "@/client/chat/types";
import { order } from "./chat-fixtures";

function orderAt(id: string, status: OrderOutput["status"], minute: number): OrderOutput {
  return { ...order(id, status), placed_at: `2026-12-24T19:${minute}:00.000Z` };
}

const turnWith = (shown: OrderOutput): Turn => ({ ...newTurn("m", "x"), order: { order: shown, placed: true } });

describe("currentOrders and orderToFollow", () => {
  it("follow the newest order that is not finished", () => {
    const turns = [orderAt("a", "PLACED", 10), orderAt("b", "PLACED", 20), orderAt("c", "DELIVERED", 30)].map(turnWith);
    expect(orderToFollow(currentOrders(turns, {}))).toBe("b");
    const finished = currentOrders(turns, { b: orderAt("b", "CANCELLED", 20) });
    expect(orderToFollow(finished)).toBe("a");
    expect(orderToFollow(currentOrders([], { a: turns[0].order!.order }))).toBeNull(); // the chat was cleared
  });

  it("show the furthest known stage, from the stream or from a later answer of Genie", () => {
    const placed = turnWith(orderAt("a", "PLACED", 10));
    const statusOf = (turns: Turn[], live: Record<string, OrderOutput>) => currentOrders(turns, live).get("a")?.status;
    expect(statusOf([placed], { a: orderAt("a", "PREPARING", 10) })).toBe("PREPARING");
    expect(statusOf([placed, turnWith(orderAt("a", "OUT_FOR_DELIVERY", 10))], { a: orderAt("a", "PREPARING", 10) })).toBe("OUT_FOR_DELIVERY");
    expect(statusOf([placed, turnWith(orderAt("a", "CANCELLED", 10))], { a: orderAt("a", "ACCEPTED", 10) })).toBe("CANCELLED");
  });
});

class FakeSource {
  static all: FakeSource[] = [];
  onopen?: () => void;
  onerror?: () => void;
  close = vi.fn();
  private listener?: (event: { data: string }) => void;
  constructor(public url: string) {
    FakeSource.all.push(this);
  }
  addEventListener(name: string, listener: (event: { data: string }) => void) {
    if (name === "order") this.listener = listener;
  }
  send(state: OrderOutput) {
    this.listener?.({ data: JSON.stringify(state) });
  }
}

function follow() {
  const onOrder = vi.fn();
  const onConnected = vi.fn();
  const stop = followOrder("a", { onOrder, onConnected, Source: FakeSource as unknown as typeof EventSource });
  return { onOrder, onConnected, stop, source: FakeSource.all.at(-1)! };
}

describe("followOrder", () => {
  it("passes on every state, and says when the stage has moved", () => {
    const { onOrder, onConnected, source } = follow();
    expect(source.url).toBe("/api/orders/a/events");
    source.onopen?.();
    source.send(order("a", "PLACED"));
    source.onerror?.(); // the connection is lost, and the browser connects again
    source.onopen?.();
    source.send(order("a", "PLACED"));
    source.send(order("a", "ACCEPTED"));
    expect(onOrder.mock.calls.map(([state, hasMoved]) => [state.status, hasMoved])).toEqual([
      ["PLACED", false],
      ["PLACED", false],
      ["ACCEPTED", true],
    ]);
    expect(onConnected.mock.calls).toEqual([[true], [false], [true]]);
    expect(source.close).not.toHaveBeenCalled();
  });

  it.each(["DELIVERED", "CANCELLED"] as const)("closes the stream itself after %s", (last) => {
    const { onConnected, source } = follow();
    source.onopen?.();
    source.send(order("a", last));
    expect(source.close).toHaveBeenCalledTimes(1);
    expect(onConnected).toHaveBeenLastCalledWith(false);
  });

  it("closes when the chat stops following", () => {
    const { stop, source } = follow();
    stop();
    expect(source.close).toHaveBeenCalledTimes(1);
  });
});
