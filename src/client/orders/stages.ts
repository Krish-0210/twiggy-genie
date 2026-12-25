// The words for the five stages of an order, and whether an order can still change.
import type { OrderStatus } from "@/server/domain/constants";

export const STAGE_TEXT: Record<OrderStatus, { label: string; now: string }> = {
  PLACED: { label: "Order placed", now: "Waiting for the restaurant to accept it." },
  ACCEPTED: { label: "Accepted", now: "The restaurant has your order." },
  PREPARING: { label: "Preparing", now: "Your food is being cooked." },
  OUT_FOR_DELIVERY: { label: "Out for delivery", now: "It is on its way to you." },
  DELIVERED: { label: "Delivered", now: "Enjoy your food." },
  CANCELLED: { label: "Cancelled", now: "Nothing will be delivered." },
};

// The stages an order goes through, in order (CANCELLED is not one of them).
export const STAGE_ORDER: OrderStatus[] = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];

export function isFinished(order: { status: OrderStatus }): boolean {
  return order.status === "DELIVERED" || order.status === "CANCELLED";
}
