import { describe, expect, it } from "vitest";
import { formatCount, formatCountdown, formatDateTime, formatDuration, formatTime, keepAmounts } from "@/client/format";

describe("times", () => {
  it("are in India time, with plain spaces", () => {
    expect(formatTime("2026-12-26T14:35:00.000Z")).toBe("8:05 pm");
    expect(formatDateTime("2026-12-26T14:35:00.000Z")).toBe("26 Dec, 8:05 pm");
  });

  it("use the date in India after midnight there", () => {
    expect(formatDateTime("2026-08-31T18:40:00.000Z")).toBe("1 Sep, 12:10 am");
  });
});

describe("formatCountdown", () => {
  it.each([
    [600_000, "10:00"],
    [581_000, "9:41"],
    [60_000, "1:00"],
    [59_001, "1:00"],
    [1, "0:01"],
    [0, "0:00"],
    [-5_000, "0:00"],
  ])("%i ms is %s", (ms, text) => {
    expect(formatCountdown(ms)).toBe(text);
  });
});

describe("formatDuration and formatCount", () => {
  it("write short plain text", () => {
    expect(formatDuration(2_140)).toBe("2.1 s");
    expect(formatCount(1, "item")).toBe("1 item");
    expect(formatCount(3, "dish", "dishes")).toBe("3 dishes");
  });
});

describe("keepAmounts", () => {
  it("joins Rs and its number, and changes nothing else", () => {
    expect(keepAmounts("Total Rs 2,045 is above Rs 500. Dear Rs yes")).toBe("Total Rs\u00a02,045 is above Rs\u00a0500. Dear Rs yes");
  });
});
