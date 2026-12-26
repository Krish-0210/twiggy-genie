import { describe, expect, it } from "vitest";
import { ORDER_STATUSES } from "@/server/domain/constants";
import {
  ACCEPTED_AT_PERCENT_OF_ETA,
  DELIVERED_AT_PERCENT_OF_ETA,
  OUT_FOR_DELIVERY_AT_PERCENT_OF_ETA,
  PREPARING_AT_PERCENT_OF_ETA,
  canCancel,
  demoNote,
  orderStatus,
  stageStartOffsetMs,
  stageTimeline,
} from "@/server/domain/order-status";

const placedAt = new Date("2026-12-23T12:00:00.000Z");
const MIN = 60_000;
const ETA = 40;

// Expected stage offsets for a 40 minute ETA: 2, 6, 24 and 40 minutes.
const ACCEPTED = (ETA * MIN * ACCEPTED_AT_PERCENT_OF_ETA) / 100;
const PREPARING = (ETA * MIN * PREPARING_AT_PERCENT_OF_ETA) / 100;
const OUT = (ETA * MIN * OUT_FOR_DELIVERY_AT_PERCENT_OF_ETA) / 100;
const DELIVERED = (ETA * MIN * DELIVERED_AT_PERCENT_OF_ETA) / 100;

function statusAt(offsetMs: number, etaMinutes = ETA, speedup = 1, cancelledAt: Date | null = null) {
  const now = new Date(placedAt.getTime() + offsetMs);
  return orderStatus({ placedAt, cancelledAt, etaMinutes }, now, speedup);
}

describe("orderStatus with speedup 1", () => {
  it("has the expected stage offsets", () => {
    expect([ACCEPTED, PREPARING, OUT, DELIVERED]).toEqual([2 * MIN, 6 * MIN, 24 * MIN, 40 * MIN]);
  });

  it("is PLACED at the start and just before ACCEPTED", () => {
    expect(statusAt(0)).toBe("PLACED");
    expect(statusAt(ACCEPTED - 1)).toBe("PLACED");
  });

  it("is ACCEPTED from 2 minutes until just before PREPARING", () => {
    expect(statusAt(ACCEPTED)).toBe("ACCEPTED");
    expect(statusAt(PREPARING - 1)).toBe("ACCEPTED");
  });

  it("is PREPARING at 6 minutes", () => {
    expect(statusAt(PREPARING)).toBe("PREPARING");
  });

  it("is OUT_FOR_DELIVERY at 24 minutes", () => {
    expect(statusAt(OUT)).toBe("OUT_FOR_DELIVERY");
  });

  it("is DELIVERED long after", () => {
    expect(statusAt(5 * 60 * MIN)).toBe("DELIVERED");
  });

  it("is PLACED before placed_at (clock skew)", () => {
    expect(statusAt(-MIN)).toBe("PLACED");
  });

  it("is DELIVERED exactly at the promised ETA, not 1 ms before", () => {
    expect(statusAt(ETA * MIN - 1)).toBe("OUT_FOR_DELIVERY");
    expect(statusAt(ETA * MIN)).toBe("DELIVERED");
  });

  it("is DELIVERED exactly at an odd promised ETA, not 1 ms before", () => {
    expect(statusAt(53 * MIN - 1, 53)).toBe("OUT_FOR_DELIVERY");
    expect(statusAt(53 * MIN, 53)).toBe("DELIVERED");
  });

  it("rounds odd ETA stage times up to a whole millisecond", () => {
    expect(Math.ceil((53 * MIN * 5) / 100)).toBe(159_000);
    expect(statusAt(158_999, 53)).toBe("PLACED");
    expect(statusAt(159_000, 53)).toBe("ACCEPTED");
  });
});

describe("cancelled orders", () => {
  it("are CANCELLED at any time, even after the ETA", () => {
    const cancelledAt = new Date(placedAt.getTime() + MIN);
    expect(statusAt(0, ETA, 1, cancelledAt)).toBe("CANCELLED");
    expect(statusAt(10 * ETA * MIN, ETA, 1, cancelledAt)).toBe("CANCELLED");
  });
});

describe("orderStatus with speedup 60", () => {
  it("is ACCEPTED at 2 seconds", () => {
    expect(statusAt(2_000, ETA, 60)).toBe("ACCEPTED");
    expect(statusAt(1_999, ETA, 60)).toBe("PLACED");
  });

  it("is DELIVERED exactly at 40 seconds, not 1 ms before", () => {
    expect(statusAt(40_000 - 1, ETA, 60)).toBe("OUT_FOR_DELIVERY");
    expect(statusAt(40_000, ETA, 60)).toBe("DELIVERED");
  });
});

describe("stageStartOffsetMs", () => {
  it("is exactly eta minutes in ms for DELIVERED with speedup 1", () => {
    expect(stageStartOffsetMs(53, DELIVERED_AT_PERCENT_OF_ETA, 1)).toBe(53 * MIN);
  });
});

describe("stageTimeline", () => {
  it("has 5 entries in order, with DELIVERED at placed_at plus the ETA", () => {
    const timeline = stageTimeline({ placedAt, etaMinutes: ETA }, 1);
    expect(timeline.map((entry) => entry.status)).toEqual([
      "PLACED",
      "ACCEPTED",
      "PREPARING",
      "OUT_FOR_DELIVERY",
      "DELIVERED",
    ]);
    expect(timeline[4].at).toBe(new Date(placedAt.getTime() + ETA * MIN).toISOString());
  });

  it("puts DELIVERED at placed_at plus 40 seconds with speedup 60", () => {
    const timeline = stageTimeline({ placedAt, etaMinutes: ETA }, 60);
    expect(timeline[4].at).toBe(new Date(placedAt.getTime() + 40_000).toISOString());
  });

  it("agrees with orderStatus at every listed instant", () => {
    for (const speedup of [1, 60]) {
      for (const entry of stageTimeline({ placedAt, etaMinutes: ETA }, speedup)) {
        const at = new Date(entry.at);
        expect(orderStatus({ placedAt, cancelledAt: null, etaMinutes: ETA }, at, speedup)).toBe(entry.status);
        const before = new Date(at.getTime() - 1);
        if (entry.status !== "PLACED") {
          expect(orderStatus({ placedAt, cancelledAt: null, etaMinutes: ETA }, before, speedup)).not.toBe(
            entry.status,
          );
        }
      }
    }
  });
});

describe("canCancel", () => {
  it("is true only for PLACED and ACCEPTED", () => {
    for (const status of ORDER_STATUSES) {
      expect(canCancel(status)).toBe(status === "PLACED" || status === "ACCEPTED");
    }
  });
});

describe("demoNote", () => {
  it("is null in real time", () => {
    expect(demoNote(1, 35)).toBeNull();
  });

  it("names the speed and the promised minutes", () => {
    expect(demoNote(10, 35)).toBe(
      "Demo speed: this order moves 10x faster than real time, so delivered_by is earlier than the promised 35 minutes.",
    );
  });
});
