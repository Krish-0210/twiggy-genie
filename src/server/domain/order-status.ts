// Order status is never stored. It is worked out from placed_at, cancelled_at,
// the order's saved eta_minutes and the current time, so it survives restarts.
// Stages follow the ETA the user was promised, so DELIVERED starts exactly when
// that ETA has passed. `speedup` (from ORDER_STATUS_SPEEDUP) divides every stage
// time, which is handy for demos.
import type { OrderStatus } from "@/server/domain/constants";

// Each stage starts at this percent of the order's ETA after placed_at.
export const ACCEPTED_AT_PERCENT_OF_ETA = 5;
export const PREPARING_AT_PERCENT_OF_ETA = 15;
export const OUT_FOR_DELIVERY_AT_PERCENT_OF_ETA = 60;
export const DELIVERED_AT_PERCENT_OF_ETA = 100;

const STAGES: { status: OrderStatus; percentOfEta: number }[] = [
  { status: "PLACED", percentOfEta: 0 },
  { status: "ACCEPTED", percentOfEta: ACCEPTED_AT_PERCENT_OF_ETA },
  { status: "PREPARING", percentOfEta: PREPARING_AT_PERCENT_OF_ETA },
  { status: "OUT_FOR_DELIVERY", percentOfEta: OUT_FOR_DELIVERY_AT_PERCENT_OF_ETA },
  { status: "DELIVERED", percentOfEta: DELIVERED_AT_PERCENT_OF_ETA },
];

// Whole milliseconds after placed_at when a stage starts.
// Math.ceil gives the first millisecond at which the stage has started, so there
// is no rounding surprise. For DELIVERED with speedup 1 this is exactly etaMinutes * 60000.
export function stageStartOffsetMs(etaMinutes: number, percentOfEta: number, speedup: number): number {
  return Math.ceil((etaMinutes * 60_000 * percentOfEta) / (100 * speedup));
}

export type OrderTiming = { placedAt: Date; cancelledAt: Date | null; etaMinutes: number };

export function orderStatus(order: OrderTiming, now: Date, speedup: number): OrderStatus {
  if (order.cancelledAt !== null) {
    return "CANCELLED";
  }
  // A negative elapsed time (clock skew) stays PLACED.
  const elapsedMs = now.getTime() - order.placedAt.getTime();
  let status: OrderStatus = "PLACED";
  for (const stage of STAGES) {
    if (stageStartOffsetMs(order.etaMinutes, stage.percentOfEta, speedup) <= elapsedMs) {
      status = stage.status;
    }
  }
  return status;
}

// When each stage starts, as ISO strings. Uses the same offsets as orderStatus,
// so the timeline and the status always agree.
export function stageTimeline(
  order: { placedAt: Date; etaMinutes: number },
  speedup: number,
): { status: OrderStatus; at: string }[] {
  return STAGES.map((stage) => ({
    status: stage.status,
    at: new Date(
      order.placedAt.getTime() + stageStartOffsetMs(order.etaMinutes, stage.percentOfEta, speedup),
    ).toISOString(),
  }));
}

// With the demo speed-up, delivered_by is earlier than the minutes the user was promised,
// so clients get a sentence that says why. Null in real time.
export function demoNote(speedup: number, etaMinutes: number): string | null {
  if (speedup === 1) return null;
  return `Demo speed: this order moves ${speedup}x faster than real time, so delivered_by is earlier than the promised ${etaMinutes} minutes.`;
}

export function canCancel(status: OrderStatus): boolean {
  return status === "PLACED" || status === "ACCEPTED";
}
