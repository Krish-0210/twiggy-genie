import { describe, expect, test } from "vitest";
import { resultFrom } from "../../scripts/eval/judge";
import { PRICE, summarise } from "../../scripts/eval/metrics";
import { compareRuns, resultTable, transcript } from "../../scripts/eval/report";
import type { IntentResult, RunFile } from "../../scripts/eval/types";
import { catalogue, intent, Scene } from "./eval-fixtures";

function ran(id: number, scene: Scene): IntentResult {
  return { id, ...resultFrom(intent(id), scene.evidence, catalogue), discarded: [], waitedMs: 0 };
}

const good = (id: number) => ran(id, new Scene().say(intent(id).text, "Which dish\nwould you like?"));
const bad = (id: number) => ran(id, new Scene().say(intent(id).text, "Hello."));
const notRun = (id: number): IntentResult => ({
  id,
  status: "not_run",
  reason: "the limit",
  evidence: null,
  verdict: null,
  discarded: [{ requests: [], violations: ["Something bad."] }],
  waitedMs: 0,
});

const run = (name: string, results: IntentResult[]): RunFile => ({
  name,
  model: "a-model",
  commit: "abc",
  startedAt: "2026-12-27T10:00:00.000Z",
  finishedAt: null,
  results,
});

const INTENTS = [4, 11, 18, 25].map(intent);

test("the table has the numbers, the price with its source, and every failure", () => {
  const text = resultTable(summarise(run("a", [good(4), bad(11), notRun(18)]), INTENTS));
  expect(text).toContain("| Task success | 1 of 2 that ran (50%) |");
  expect(text).toContain("| Not run | 2 of 4 |");
  expect(text).toContain("| Constraint violations | 1 (1 in discarded attempts) |");
  expect(text).toContain(PRICE.url);
  expect(text).toContain("2026-12-27");
  expect(text).toContain("- 11: asks_clarifying_question: The first reply asks no question.");
  expect(text).toContain("- 18: the limit");
  expect(text).toContain("- 25: not started");
  expect(text).toContain("- 18: Something bad. (discarded attempt)");
});

test("an empty run has dashes and no NaN", () => {
  const text = resultTable(summarise(run("a", []), INTENTS));
  expect(text).toContain("0 of 0 that ran (-)");
  expect(text).not.toMatch(/NaN|null|undefined/);
});

describe("compareRuns", () => {
  const before = run("baseline", [good(4), bad(11), bad(18), good(25)]);
  const after = run("after", [good(4), good(11), notRun(18)]);

  test("only over the intents that ran in both, and says so", () => {
    const text = compareRuns(before, after, INTENTS);
    expect(text).toContain("Compared over the 2 intents that ran in both: 4, 11.");
    expect(text).toContain("Not compared: 18, 25.");
    expect(text).toContain("| Measure | baseline | after |");
    expect(text).toContain("| Task success | 1 of 2 that ran (50%) | 2 of 2 that ran (100%) |");
    expect(text).toContain("Failed before, pass now: 11.");
    expect(text).toContain("Passed before, fail now: none.");
    // A violation outside the comparison must not vanish.
    expect(text).toContain("0 in baseline, 1 in after");
  });
});

describe("transcript", () => {
  test("shows messages, calls, database, checks and violations", () => {
    const { text } = intent(8);
    const scene = new Scene()
      .say(text, "Shall I\nplace it?", { see: ["D0478"], add: { D0478: 2 }, preview: true }, {
        blocked: [{ tool: "place_order", code: "CONFIRM_IN_LATER_TURN" }],
      })
      .say("yes", "Done.", { place: "order" })
      .changeOrder({ address: "Elsewhere" });
    const written = transcript(run("a", [ran(8, scene)]), [intent(8)], catalogue);
    for (const part of [
      "# Eval run: a",
      "not finished",
      "## 8: FAIL",
      "- Profile: nonveg, no allergens, Mumbai, budget Rs 500",
      '- Expect: {"confirm_before_order":true}',
      "> User: chicken biryani for two",
      "> Genie: Shall I\n> place it?",
      '- add_to_cart `{"dish_id":"D0478","quantity":2}`: ok, 1 dish: Hyderabadi Chicken Biryani',
      "- place_order: stopped by the gate, CONFIRM_IN_LATER_TURN",
      "bill cnf_1: 2 x Hyderabadi Chicken Biryani",
      "order order_1 for cnf_1",
      "- The app asks for a yes.",
      "- ok confirm_before_order: ",
      "- VIOLATION: The order order_1 has an address that is not the profile's.",
      "- Note: ",
    ]) {
      expect(written).toContain(part);
    }
  });

  test("an intent that did not run, and one that is not in the run", () => {
    const written = transcript(run("a", [notRun(18)]), INTENTS, catalogue);
    expect(written).toContain("## 18: NOT RUN");
    expect(written).toContain("VIOLATION in a discarded attempt: Something bad.");
    expect(written).not.toContain("## 25");
  });
});
