// Live orders in the chat, without React. The chat keeps what the server said when Genie answered;
// this adds what the order stream says now. Nothing here sends a message or changes the chat.
import { isFinished, STAGE_ORDER } from "@/client/orders/stages";
import type { OrderStatus } from "@/server/domain/constants";
import type { OrderOutput, Turn } from "./types";

// An order only moves forward, so the state that is furthest is the newest one.
function progress(order: OrderOutput): number {
  return isFinished(order) ? STAGE_ORDER.length : STAGE_ORDER.indexOf(order.status);
}

// The newest known state of every order in the chat. live: what the stream has sent, by order id.
export function currentOrders(turns: Turn[], live: Record<string, OrderOutput>): Map<string, OrderOutput> {
  const orders = new Map<string, OrderOutput>();
  for (const turn of turns) {
    if (!turn.order) continue;
    const { order } = turn.order;
    for (const state of [order, live[order.order_id]]) {
      const known = orders.get(order.order_id);
      if (state && (!known || progress(state) >= progress(known))) orders.set(order.order_id, state);
    }
  }
  return orders;
}

// The one order to follow: the newest that is not finished. After a reload an old order can still
// look unfinished; its stream answers with the last state and ends, and then the next one is asked.
export function orderToFollow(orders: Map<string, OrderOutput>): string | null {
  const running = [...orders.values()].filter((order) => !isFinished(order));
  running.sort((a, b) => Date.parse(b.placed_at) - Date.parse(a.placed_at));
  return running[0]?.order_id ?? null;
}

type FollowOptions = {
  onOrder: (order: OrderOutput, hasMoved: boolean) => void; // hasMoved: the stage changed while we looked
  onConnected: (connected: boolean) => void;
  Source?: new (url: string) => EventSource; // tests pass a fake one
};

// Opens the stream and returns the function that closes it. After a lost connection the browser
// connects again by itself, except when the server refuses: then the last state stays.
export function followOrder(orderId: string, { onOrder, onConnected, Source = EventSource }: FollowOptions): () => void {
  const source = new Source(`/api/orders/${orderId}/events`);
  let status: OrderStatus | null = null;
  source.onopen = () => onConnected(true);
  source.onerror = () => onConnected(false);
  source.addEventListener("order", (event: MessageEvent<string>) => {
    const order = JSON.parse(event.data) as OrderOutput;
    const hasMoved = status !== null && status !== order.status;
    status = order.status;
    // Closed here, or the browser would connect again when the server ends the stream.
    if (isFinished(order)) {
      source.close();
      onConnected(false);
    }
    onOrder(order, hasMoved);
  });
  return () => source.close();
}
