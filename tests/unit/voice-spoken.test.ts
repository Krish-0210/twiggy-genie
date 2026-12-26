import { describe, expect, it, test } from "vitest";
import { confirmationCard } from "@/client/chat/confirmation";
import { billQuestion, type OpenBill, spokenReply, toChunks } from "@/client/voice/spoken";
import { ask, BEFORE_EXPIRY, done, liveTurn, previewEvent, tool } from "./chat-fixtures";

const ADDRESS = "12 (B) Main Road,  Indiranagar";

describe("spokenReply", () => {
  it.each([
    ["Your total is Rs 2,045, please confirm.", "Your total is 2045 rupees, please confirm."],
    ["Total: Rs **2,00,000**.", "Total: 200000 rupees."],
    ["₹99.50 only", "99.50 rupees only"],
    ["कुल Rs 1,231 है।", "कुल 1231 रुपये है।"],
    ["**Two** dishes:\n- Dosa\n* Idli\n\nEnjoy 🎉!", "Two dishes:\nDosa\nIdli\nEnjoy!"],
    ["Done 👍🏽 👨‍👩‍👧 🇮🇳\n🙂", "Done"],
    ["", ""],
  ])("%j", (text, spoken) => {
    expect(spokenReply(text, null)).toBe(spoken);
  });

  it("keeps the joiners inside Hindi words", () => {
    expect(spokenReply("शक्\u200Dति", null)).toBe("शक्\u200Dति");
  });

  it.each([
    [`It goes to ${ADDRESS}.`, "It goes to your address."],
    ["It goes to **12 (B) main road, Indiranagar**.", "It goes to your address."],
    ["To 12 (B) *Main* Road, Indiranagar", "To your address"],
    [`यह ${ADDRESS} पर आएगा।`, "यह आपका पता पर आएगा।"],
  ])("never says the address: %j", (text, spoken) => {
    expect(spokenReply(text, ADDRESS)).toBe(spoken);
  });

  it("copes with a strange address", () => {
    expect(spokenReply("Delivered to गांधी रोड soon, ₹20.", "गांधी रोड")).toBe("Delivered to your address soon, 20 rupees.");
    expect(spokenReply("To Rs 5 Lane", "Rs 5 Lane")).toBe("To your address");
    expect(spokenReply("A masala dosa", "A")).toBe("your address masala dosa");
    expect(spokenReply("Masala dosa", "sala")).toBe("Masala dosa");
    expect(spokenReply("Masala dosa", "  ")).toBe("Masala dosa");
  });
});

describe("billQuestion", () => {
  const bill = (kind: "order" | "high_value", total: number) =>
    confirmationCard(
      [
        liveTurn("m1", "dosa", [...tool("preview_order"), previewEvent("c1", total), ask("order", "c1", total), done()]),
        ...(kind === "high_value"
          ? [
              liveTurn("m2", "yes", [
                ...tool("place_order", "EXTRA_CONFIRMATION_REQUIRED"),
                ask("high_value", "c1", total),
                done(),
              ]),
            ]
          : []),
      ],
      BEFORE_EXPIRY,
    ) as OpenBill;

  test("asks with the total of the bill", () => {
    expect(billQuestion(bill("order", 686), "en")).toBe(
      "The total is 686 rupees. Shall I place this order? Press Confirm, or answer yes and press Send.",
    );
    expect(billQuestion(bill("order", 686), "hi")).toBe(
      "कुल 686 रुपये है। क्या मैं यह ऑर्डर कर दूँ? Confirm दबाइए, या हाँ बोलकर Send दबाइए।",
    );
  });

  test("asks the second question", () => {
    expect(billQuestion(bill("high_value", 2058), "en")).toBe(
      "This order is above 2000 rupees, so I ask again. The total is 2058 rupees. Shall I place it? Press the Yes button, or answer yes and press Send.",
    );
    expect(billQuestion(bill("high_value", 2058), "hi")).toBe(
      "यह ऑर्डर 2000 रुपये से ज़्यादा है, इसलिए एक बार फिर पूछना है। कुल 2058 रुपये है। क्या मैं यह ऑर्डर कर दूँ? Yes वाला बटन दबाइए, या हाँ बोलकर Send दबाइए।",
    );
  });
});

describe("toChunks", () => {
  it.each([
    ["One. Two! Three? Four", ["One.", "Two!", "Three?", "Four"]],
    ["हाँ। ठीक है॥ और?", ["हाँ।", "ठीक है॥", "और?"]],
    ["Rated 4.5 stars. Pay Rs. 231 now.", ["Rated 4.5 stars.", "Pay Rs. 231 now."]],
    ["Wait... what?!\nNew line\n\nEnd", ["Wait...", "what?!", "New line", "End"]],
    ["", []],
  ])("%j", (text, chunks) => {
    expect(toChunks(text)).toEqual(chunks);
  });

  it.each([
    "with commas, ".repeat(40).trim(),
    "only spaces here ".repeat(40).trim(),
    `${"x".repeat(180)} after`,
    `${"कुछ तीखा खाना, ".repeat(30)}बस। Done. ${"word ".repeat(80)}`.trim(),
  ])("cuts long sentences and loses nothing", (text) => {
    const chunks = toChunks(text);
    expect(chunks.length).toBeGreaterThan(1);
    expect(Math.max(...chunks.map((chunk) => chunk.length))).toBeLessThanOrEqual(180);
    expect(chunks.join(" ")).toBe(text);
  });

  it("cuts at a comma first", () => {
    const [first] = toChunks(`${"a".repeat(100)}, ${"b ".repeat(60)}`);
    expect(first).toBe(`${"a".repeat(100)},`);
  });

  it("keeps one very long word whole", () => {
    const word = "x".repeat(400);
    expect(toChunks(word)).toEqual([word]);
    expect(toChunks(`${word} end`)).toEqual([word, "end"]);
  });
});
