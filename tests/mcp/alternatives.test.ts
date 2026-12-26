// An empty search over /mcp offers dishes that this user can really order. Checked for the
// profiles of all 40 intents against the dataset files.
import { describe, expect, it } from "vitest";
import { expectSafeAlternatives, type OfferedDish, PROFILES, SEARCHES } from "../integration/alternatives-check";
import { call, ERAS, expectSuccess, withSession } from "./helpers";

type EmptyReason = { alternatives: OfferedDish[]; alternatives_note: string | null };

describe("alternatives of an empty search", () => {
  it.each(PROFILES)("profile of intent $id: every alternative is safe, and the first can be added", async ({ id, profile }) => {
    // Both kinds of client get the same results, so the profiles take turns.
    await withSession(ERAS[id % ERAS.length], profile, async ({ client }) => {
      let offers = 0;
      for (const args of SEARCHES) {
        const about = `intent ${id}, ${JSON.stringify(args)}`;
        const result = await call(client, "search_restaurants", args);
        const reason = expectSuccess(result).empty_reason as EmptyReason | null;
        if (reason === null) continue;

        const { alternatives, alternatives_note: note } = reason;
        expectSafeAlternatives(alternatives, profile, about);
        if (alternatives.length === 0) {
          expect(note, about).toBeNull();
          continue;
        }
        const lines = result.text.split("\n");
        expect(lines, about).toHaveLength(2 + alternatives.length);
        expect(lines[1], about).toBe(note);

        const [first] = alternatives;
        const cart = expectSuccess(await call(client, "add_to_cart", { dish_id: first.id, replace_cart: true }));
        expect((cart.items as { dish_id: string }[]).map((item) => item.dish_id), about).toContain(first.id);
        offers += 1;
      }
      // "zzzz", at most Rs 1, and within 1 minute never match, so there is always something to offer.
      expect(offers).toBeGreaterThanOrEqual(3);
    });
  });
});
