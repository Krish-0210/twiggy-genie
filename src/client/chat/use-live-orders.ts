// Follows the newest running order of the chat. Only one stream is open at a time. It closes when the
// order is finished, when the chat is cleared and when the user leaves the page, also to log out.
import { useEffect, useMemo, useState } from "react";
import { STAGE_TEXT } from "@/client/orders/stages";
import { currentOrders, followOrder, orderToFollow } from "./live-orders";
import type { OrderOutput, Turn } from "./types";

export type LiveOrders = {
  orders: Map<string, OrderOutput>; // the newest known state, by order id
  connectedTo: string | null; // the order whose stream is connected now
};

export function useLiveOrders(turns: Turn[]): LiveOrders & { stageNews: string } {
  const [live, setLive] = useState<Record<string, OrderOutput>>({});
  const [connectedTo, setConnectedTo] = useState<string | null>(null);
  const [stageNews, setStageNews] = useState(""); // for screen readers
  const orders = useMemo(() => currentOrders(turns, live), [turns, live]);
  const orderId = orderToFollow(orders);

  useEffect(() => {
    if (orderId === null) return;
    return followOrder(orderId, {
      onOrder: (order, hasMoved) => {
        setLive((known) => ({ ...known, [orderId]: order }));
        if (hasMoved) setStageNews(`Your order from ${order.restaurant.name}: ${STAGE_TEXT[order.status].label}.`);
      },
      onConnected: (connected) => setConnectedTo(connected ? orderId : null),
    });
  }, [orderId]);

  return { orders, connectedTo, stageNews };
}
