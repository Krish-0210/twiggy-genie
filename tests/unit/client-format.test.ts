import { describe, expect, it } from "vitest";
import { formatCount, formatCountdown, formatDateTime, formatDuration, formatRupees, formatTime, showReply, showRupeeSign } from "@/client/format";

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

describe("formatRupees", () => {
  it.each([
    [0, "₹0"],
    [231, "₹231"],
    [2045, "₹2,045"],
    [200000, "₹2,00,000"],
  ])("%i is %s, with Indian grouping", (amount, text) => {
    expect(formatRupees(amount)).toBe(text);
  });
});

describe("showRupeeSign", () => {
  it("writes the rupee sign for Rs before a number, with or without a dot or space", () => {
    expect(showRupeeSign("Rs 231")).toBe("₹231");
    expect(showRupeeSign("Rs. 231")).toBe("₹231");
    expect(showRupeeSign("Rs.231")).toBe("₹231");
    expect(showRupeeSign("Rs 2,000")).toBe("₹2,000");
  });

  it("changes every price in a sentence and nothing else", () => {
    expect(showRupeeSign("Total Rs 686 is above your default budget of Rs 500.")).toBe(
      "Total ₹686 is above your default budget of ₹500.",
    );
    expect(showRupeeSign("Dear Rs yes. Rs")).toBe("Dear Rs yes. Rs");
    expect(showRupeeSign("ARs 5 and Rsx")).toBe("ARs 5 and Rsx");
  });
});

describe("showReply", () => {
  it.each([
    ["**Total:** Rs **231**", "Total: ₹231"],
    ["__Total__", "Total"],
    ["***Hot***", "Hot"],
    ["*really*", "really"],
    ["**Very *hot***", "Very hot"],
    ["## Your bill", "Your bill"],
    ["- Dosa", "• Dosa"],
    ["* Dosa", "• Dosa"],
    ["  - Dosa", "  • Dosa"],
    ["`Dosa`", "Dosa"],
    ["```", ""],
    ["---", ""],
    ["Your bill\n---\nDosa", "Your bill\nDosa"],
    ["- **Dosa**\n- *Idli*", "• Dosa\n• Idli"],
  ])("takes the Markdown signs out of %j", (text, shown) => {
    expect(showReply(text, false)).toBe(shown);
  });

  it.each(["#1 pick", "2 * 3", "2 ** 3", "2**3", "5*", "a_b__c", "dish_id", "-5", "*T&C apply", "**a\nb**"])(
    "leaves %j as it is",
    (text) => {
      expect(showReply(text, false)).toBe(text);
    },
  );

  it.each([
    ["Here: **Tot", "Here: Tot"],
    ["Here: **", "Here: "],
    ["Here: *", "Here: "],
    ["**Total:*", "Total:"],
    ["Order `Dos", "Order Dos"],
    ["Your bill\n-", "Your bill\n"],
    ["Your bill\n##", "Your bill\n"],
  ])("holds back a sign that is not finished in %j", (text, shown) => {
    expect(showReply(text, true)).toBe(shown);
  });

  it("never shows a star while a reply arrives", () => {
    const reply = "**Total:** Rs 231\n- Dosa";
    for (let end = 0; end <= reply.length; end++) {
      expect(showReply(reply.slice(0, end), true)).not.toContain("*");
    }
    expect(showReply(reply, true)).toBe("Total: ₹231\n• Dosa");
  });
});
