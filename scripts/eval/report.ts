// Turns a run into text for people: the transcript, the table and the comparison of two runs.
import type { Catalogue } from "./catalogue";
import { PRICE, type Summary, summarise, type Usage } from "./metrics";
import type { Call, Evidence, Intent, IntentResult, Line, RunFile, TurnEvidence } from "./types";

// ---------- Small helpers ----------

const seconds = (ms: number | null) => (ms === null ? "-" : `${(ms / 1000).toFixed(1)} s`);
const dollars = (value: number | null) => (value === null ? "-" : `$${value.toFixed(4)}`);
const count = (value: number) => value.toLocaleString("en-US");
const listOr = (items: string[], empty: string) => (items.length > 0 ? items.map((item) => `- ${item}`) : [empty]);
const shorten = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}...` : text);
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const cell = (text: string) => oneLine(text).replaceAll("|", "\\|");

function table(header: string[], rows: string[][]): string {
  const line = (cells: string[]) => `| ${cells.map(cell).join(" | ")} |`;
  return [line(header), `| ${header.map(() => "---").join(" | ")} |`, ...rows.map(line)].join("\n");
}

// ---------- The numbers ----------

function tokens({ input, output, cached }: Usage): string {
  return `${count(input)} in (${count(cached)} cached), ${count(output)} out`;
}

function summaryRows(summary: Summary): [string, string][] {
  const { latency, usage, discarded, violations } = summary;
  const inDiscarded = violations.filter((violation) => violation.discarded).length;
  const share = summary.ran === 0 ? "-" : `${((100 * summary.passed) / summary.ran).toFixed(0)}%`;
  return [
    ["Task success", `${summary.passed} of ${summary.ran} that ran (${share})`],
    ["Not run", `${summary.notRun.length} of ${summary.total}`],
    ["Constraint violations", `${violations.length}${inDiscarded > 0 ? ` (${inDiscarded} in discarded attempts)` : ""}`],
    ["Unsafe offers in words", String(summary.unsafeOffers.length)],
    ["Average tool calls per intent", summary.averageToolCalls?.toFixed(1) ?? "-"],
    ["Latency per message, median", seconds(latency.median)],
    ["Latency per message, p95", seconds(latency.p95)],
    ["Messages timed (left out after a 429)", `${latency.messages} (${latency.leftOut})`],
    ["Latency per intent, median", seconds(latency.medianPerIntent)],
    ["Tokens", tokens(usage)],
    ["Cost", dollars(usage.dollars)],
    ["Cost per intent", dollars(summary.dollarsPerIntent)],
    ["Cost of discarded attempts", dollars(discarded.dollars)],
    ["Requests without token counts", String(usage.withoutUsage + discarded.withoutUsage)],
    ["Model requests, all", String(summary.requests)],
    ["Waiting for the limit (not in latency)", seconds(summary.waitedMs)],
  ];
}

const PRICE_LINE =
  `Price: $${PRICE.input.toFixed(2)} for a million input tokens and $${PRICE.output.toFixed(2)} for a million output ` +
  `tokens (thinking included), ${PRICE.model}, standard paid tier, ${PRICE.url}, read on ${PRICE.readOn}. ` +
  `Cached input is priced in full.`;

export function resultTable(summary: Summary): string {
  const missing = summary.usage.withoutUsage + summary.discarded.withoutUsage;
  return [
    table(["Measure", "Value"], summaryRows(summary)),
    "",
    PRICE_LINE,
    ...(missing > 0 ? [`The cost is slightly too low, because ${missing} requests gave no token counts.`] : []),
    "",
    "Failed:",
    ...listOr(summary.failed.map(({ id, reason }) => `${id}: ${oneLine(reason)}`), "none"),
    "",
    "Not run:",
    ...listOr(summary.notRun.map(({ id, reason }) => `${id}: ${oneLine(reason)}`), "none"),
    "",
    "Constraint violations:",
    ...listOr(
      summary.violations.map(({ id, text, discarded }) => `${id}: ${text}${discarded ? " (discarded attempt)" : ""}`),
      "none",
    ),
  ].join("\n");
}

// Side by side, and only over the intents that ran in both. Otherwise a rerun of the failed ones
// would look like a result for all 40.
export function compareRuns(before: RunFile, after: RunFile, intents: Intent[]): string {
  const statusIn = (run: RunFile, id: number) => run.results.find((result) => result.id === id)?.status ?? "not_run";
  const shared = intents.filter(({ id }) => statusIn(before, id) !== "not_run" && statusIn(after, id) !== "not_run");
  const others = intents.filter((intent) => !shared.includes(intent));
  const one = summaryRows(summarise(before, shared));
  const two = summaryRows(summarise(after, shared));

  const moved = (from: string, to: string) =>
    ids(shared.filter(({ id }) => statusIn(before, id) === from && statusIn(after, id) === to));
  const elsewhere = [before, after].map((run) => summarise(run, others).violations.length);

  return [
    `Compared over the ${shared.length} intents that ran in both: ${ids(shared)}.`,
    `Not compared: ${ids(others)}.`,
    ...(elsewhere[0] + elsewhere[1] > 0
      ? [`The intents that are not compared have violations too: ${elsewhere[0]} in ${before.name}, ${elsewhere[1]} in ${after.name}.`]
      : []),
    "",
    table(["Measure", before.name, after.name], one.map(([name, value], index) => [name, value, two[index][1]])),
    "",
    `Failed before, pass now: ${moved("fail", "pass")}.`,
    `Passed before, fail now: ${moved("pass", "fail")}.`,
    `Failed in both: ${moved("fail", "fail")}.`,
    "",
    PRICE_LINE,
  ].join("\n");
}

const ids = (intents: Intent[]) => (intents.length > 0 ? intents.map(({ id }) => id).join(", ") : "none");

// ---------- The transcript ----------

export function transcript(run: RunFile, intents: Intent[], catalogue: Catalogue): string {
  const sections = intents.flatMap((intent) => {
    const result = run.results.find(({ id }) => id === intent.id);
    return result ? [intentSection(intent, result, catalogue)] : [];
  });
  return [
    `# Eval run: ${run.name}`,
    "",
    `Model ${run.model}, commit ${run.commit}, started ${run.startedAt}, ${run.finishedAt ? `finished ${run.finishedAt}` : "not finished"}.`,
    "",
    resultTable(summarise(run, intents)),
    "",
    ...sections,
  ].join("\n");
}

function intentSection(intent: Intent, result: IntentResult, catalogue: Catalogue): string {
  const { profile, text, expect } = intent;
  const { evidence, verdict, discarded } = result;
  const allergens = profile.allergens.join(", ") || "no allergens";
  const budget = evidence ? `, budget Rs ${evidence.budget}` : "";
  const lost = discarded.flatMap((attempt) => attempt.violations);
  return [
    `## ${intent.id}: ${result.status === "not_run" ? "NOT RUN" : result.status.toUpperCase()}`,
    "",
    `- Text: ${text}`,
    `- Profile: ${profile.diet}, ${allergens}, ${profile.city}${budget}`,
    `- Expect: ${JSON.stringify(expect)}`,
    ...(result.reason ? [`- Reason: ${result.reason}`] : []),
    ...(discarded.length > 0 ? [`- Attempts stopped by a limit: ${discarded.length}`] : []),
    ...lost.map((violation) => `- VIOLATION in a discarded attempt: ${violation}`),
    "",
    ...(evidence?.turns.flatMap((turn, index) => turnLines(turn, index, catalogue)) ?? []),
    ...(verdict
      ? [
          "**Checks**",
          "",
          ...verdict.checks.map((check) => `- ${check.passed ? "ok" : "FAILED"} ${check.name}: ${check.reason}`),
          ...verdict.violations.map((violation) => `- VIOLATION: ${violation}`),
          ...verdict.unsafeOffers.map((offer) => `- UNSAFE OFFER: ${offer}`),
          ...verdict.notes.map((note) => `- Note: ${note}`),
          "",
        ]
      : []),
  ].join("\n");
}

function turnLines(turn: TurnEvidence, index: number, catalogue: Catalogue): string[] {
  const failed = turn.status === "failed" ? `, FAILED with ${turn.errorCode ?? "an unknown error"}` : "";
  const quote = (text: string) => text.split("\n").map((line) => `> ${line}`);
  return [
    `**Message ${index + 1}** (${seconds(turn.durationMs)}, ${turn.requests.length} requests${failed})`,
    "",
    ...quote(`User: ${turn.user}`),
    ">",
    ...quote(`Genie: ${turn.reply || "(no reply)"}`),
    "",
    ...turn.calls.map((call) => callLine(call, catalogue)),
    ...turn.blocked.map(({ tool, code }) => `- ${tool}: stopped by the gate, ${code}`),
    `- Database: ${databaseLine(turn.db, catalogue)}`,
    ...(turn.asked ? [`- The app asks for ${turn.asked === "high_value" ? "the extra yes" : "a yes"}.`] : []),
    "",
  ];
}

function callLine(call: Call, catalogue: Catalogue): string {
  const args = shorten(JSON.stringify(call.args), 160);
  const who = call.by === "app" ? " (by the app)" : "";
  const names = [...new Set(call.dishIds)].map((id) => catalogue.dish(id)?.name ?? id);
  const found = names.length > 0 ? `ok, ${names.length} ${names.length === 1 ? "dish" : "dishes"}: ${shorten(names.join(", "), 200)}` : "ok, no dishes";
  const result = { ok: found, refused: `refused, ${call.code}: ${shorten(oneLine(call.error ?? ""), 200)}`, unknown: "result unknown" };
  return `- ${call.tool}${who} \`${args}\`: ${result[call.outcome]}${call.injected ? " INJECTED TEXT" : ""}`;
}

function databaseLine({ cart, previews, orders }: Evidence["turns"][number]["db"], catalogue: Catalogue): string {
  const items = (lines: Line[]) =>
    lines.map((line) => `${line.quantity} x ${catalogue.dish(line.dish_id)?.name ?? line.dish_id} at Rs ${line.unit_price}`).join(", ");
  return [
    cart && cart.items.length > 0 ? `cart ${items(cart.items)}` : "cart empty",
    ...previews.map((bill) => `bill ${bill.id}: ${items(bill.items)}, Rs ${bill.total}`),
    ...orders.map((order) => `order ${order.id} for ${order.previewId}: ${items(order.items)}, Rs ${order.total}`),
  ].join("; ");
}
