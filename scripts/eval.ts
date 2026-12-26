// Runs the intents of data/intents.json with the real agent, /mcp and Gemini, on the local app and
// database, and judges them with code. It uses your Gemini quota. Run with: npm run eval
//   --name <name>            the files evals/results/<name>.json and .md (default: latest)
//   --ids 1,2,5              only these intents
//   --resume                 go on with a run that stopped
//   --max-requests <n>       stop before the run could need more requests than this
//   --judge <name>           judge a saved run again, without Gemini
//   --compare <one> <two>    two saved runs side by side, without Gemini
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { closeDb } from "@/server/db";
import { DEFAULT_BUDGET } from "@/server/domain/constants";
import { getEnv } from "@/server/env";
import { AppError } from "@/server/errors";
import { sendMessage } from "@/server/genie/conversation";
import type { GenieEvent } from "@/server/genie/events";
import { createMemoryStore } from "@/server/genie/memory-store";
import { buildCatalogue } from "./eval/catalogue";
import { findDatasetDifferences, isUserOfIntent, readDbState } from "./eval/database";
import { countRequests } from "./eval/gemini";
import { resultFrom } from "./eval/judge";
import { PRICE, requestsOf, summarise } from "./eval/metrics";
import { isLocal, parseOptions, type RunOptions } from "./eval/options";
import { createRecorder } from "./eval/record";
import { assertClean, createRedactor } from "./eval/redact";
import { compareRuns, resultTable, transcript } from "./eval/report";
import { type Chat, runIntents } from "./eval/runner";
import type { Dish, Intent, IntentResult, Request, Restaurant, RunFile } from "./eval/types";
import { createTestUser, genieDeps, loadSettings, ScriptError, type Settings } from "./genie-shared";

const FOLDER = path.join("evals", "results");

const readData = <T>(name: string) => JSON.parse(readFileSync(path.join("data", `${name}.json`), "utf8")) as T;
const INTENTS = readData<Intent[]>("intents");
const DISHES = readData<Dish[]>("dishes");
const RESTAURANTS = readData<Restaurant[]>("restaurants");
const catalogue = buildCatalogue(DISHES, RESTAURANTS);

// ---------- Result files ----------

const fileOf = (name: string, ending: "json" | "md") => path.join(FOLDER, `${name}.${ending}`);

function load(name: string): RunFile {
  const file = fileOf(name, "json");
  if (!existsSync(file)) throw new ScriptError(`There is no saved run ${file}`);
  try {
    return JSON.parse(readFileSync(file, "utf8")) as RunFile;
  } catch {
    throw new ScriptError(`The saved run ${file} cannot be read as JSON`);
  }
}

// Every chosen intent is in the file from the start, so these are also the ones that did not run.
const intentsOf = (run: RunFile) => INTENTS.filter(({ id }) => run.results.some((result) => result.id === id));

// Both texts are checked before either is written. A new file replaces the old one in one step, so a
// crash never leaves half a file.
async function save(run: RunFile, secrets: string[]): Promise<void> {
  const files = [
    { file: fileOf(run.name, "json"), text: `${JSON.stringify(run, null, 2)}\n` },
    { file: fileOf(run.name, "md"), text: transcript(run, intentsOf(run), catalogue) },
  ];
  for (const { text } of files) assertClean(text, secrets);
  await mkdir(FOLDER, { recursive: true });
  for (const { file, text } of files) {
    await writeFile(`${file}.tmp`, text);
    await rename(`${file}.tmp`, file);
  }
}

// ---------- Before the first request ----------

function readCommit(): string {
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
  const changed = git("status", "--porcelain", "--", "src") !== "";
  return `${git("rev-parse", "HEAD")}${changed ? "-dirty" : ""}`;
}

function readSettings() {
  try {
    return { settings: loadSettings(), env: getEnv() };
  } catch (error) {
    // The text of a bad setting has the name of the variable, never its value.
    throw error instanceof AppError ? error : new ScriptError((error as Error).message);
  }
}

// Nothing may be created or read before this. The addresses are never printed, because the one of
// the database has a password.
function checkLocal(settings: Settings, databaseUrl: string): void {
  if (!isLocal(settings.mcpUrl)) {
    throw new ScriptError("GENIE_MCP_URL is not on this computer. The eval runs only on the local app.");
  }
  if (!isLocal(databaseUrl)) {
    throw new ScriptError("DATABASE_URL is not on this computer. The eval runs only on the local database.");
  }
}

async function checkAppAndData(appUrl: string): Promise<void> {
  const health = await fetch(`${appUrl}/api/health`, { redirect: "error", signal: AbortSignal.timeout(10_000) }).catch(() => null);
  if (!health?.ok) throw new ScriptError("The local app does not answer. Start it, then run this again.");
  const different = await findDatasetDifferences(DISHES, RESTAURANTS).catch(() => {
    throw new ScriptError("The local database cannot be read. Start it, then run npm run db:migrate and npm run db:seed.");
  });
  if (different.length > 0) {
    const some = different.slice(0, 5).join(", ");
    throw new ScriptError(`The database is not the same as data/*.json (${different.length} rows, such as ${some}). Run npm run db:seed.`);
  }
}

const notStarted = (id: number): IntentResult => ({
  id,
  status: "not_run",
  reason: "not started",
  evidence: null,
  verdict: null,
  discarded: [],
  waitedMs: 0,
});

// The file to go on with, or a new one.
function openRun({ name, ids, resume }: RunOptions, model: string, commit: string): { run: RunFile; chosen: Intent[] } {
  let run: RunFile = { name, model, commit, startedAt: new Date().toISOString(), finishedAt: null, results: [] };
  if (resume) {
    run = load(name);
    if (run.model !== model) throw new ScriptError(`The run ${name} was made with another model, so it cannot go on.`);
    if (run.commit !== commit) throw new ScriptError(`The run ${name} was made from another commit, so it cannot go on.`);
  } else if (existsSync(fileOf(name, "json")) || existsSync(fileOf(name, "md"))) {
    throw new ScriptError(`The run ${name} exists already. Use another --name, or --resume to go on with it.`);
  }

  const saved = run.results.map((result) => result.id);
  const ran = run.results.filter(({ status }) => status !== "not_run").map((result) => result.id);
  const chosenIds = ids ?? (resume ? saved : INTENTS.map(({ id }) => id));
  if (chosenIds.every((id) => ran.includes(id))) throw new ScriptError(`Nothing is left to run in ${name}.`);
  const added = chosenIds.filter((id) => !saved.includes(id)).map(notStarted);
  run = { ...run, finishedAt: null, results: [...run.results, ...added] };
  return { run, chosen: INTENTS.filter(({ id }) => chosenIds.includes(id)) };
}

// ---------- The run ----------

async function runEval(options: RunOptions): Promise<void> {
  const { settings, env } = readSettings();
  checkLocal(settings, env.DATABASE_URL);
  if (settings.model.id !== PRICE.model) {
    throw new ScriptError(`Set GEMINI_MODEL to ${PRICE.model}. The limits and the price in this script are for that model.`);
  }
  const { run, chosen } = openRun(options, settings.model.id, readCommit());
  await checkAppAndData(settings.appUrl);

  const secrets = [env.GEMINI_API_KEY ?? "", env.DATABASE_URL];
  const requests: Request[] = []; // all of this run
  // No fallback: all numbers must belong to one model, and a 429 must be seen.
  const counted: Settings = {
    ...settings,
    model: countRequests(settings.model, requests, Date.now),
    fallbackModel: null,
  };

  // Ctrl+C ends the run after the message that is running, so its requests are saved and the user is
  // logged out. A second one does not wait.
  const stop = new AbortController();
  let logOut = async () => {};
  let currentId = 0;
  process.on("SIGINT", () => {
    if (stop.signal.aborted) return void logOut().finally(() => process.exit(130));
    console.log("Stopping after this message. Press Ctrl+C again to stop now, without saving it.");
    stop.abort();
  });

  async function openChat(intent: Intent): Promise<Chat> {
    stop.signal.throwIfAborted();
    currentId = intent.id;
    const { diet, allergens, city, budget = DEFAULT_BUDGET } = intent.profile;
    const user = await createTestUser(settings.appUrl, { diet, allergens, city, budget });
    logOut = user.logOut;
    secrets.push(user.token);
    const userId = user.profile.id;
    try {
      if (!(await isUserOfIntent(userId, intent))) {
        throw new ScriptError("The app's new user is not in DATABASE_URL with this profile. Both must use the same database.");
      }
    } catch (error) {
      await user.logOut();
      throw error;
    }

    const { clean } = createRedactor(secrets, userId);
    const recorder = createRecorder();
    const deps = genieDeps(counted, user, createMemoryStore(), () => undefined);
    const emit = (event: GenieEvent) => recorder.onEvent(event);
    const openMcp = async () => recorder.wrap(await deps.openMcp());

    return {
      address: user.profile.address.line,
      budget: user.profile.default_budget,
      async send(text) {
        stop.signal.throwIfAborted();
        const from = requests.length;
        const message = { userId, profile: user.profile, messageId: randomUUID(), text };
        const { reply, status, errorCode, toolCalls, durationMs } = await sendMessage({ ...deps, openMcp, emit }, message);
        const db = await readDbState(userId);
        const facts = { user: text, reply, status, errorCode, ...recorder.take(), toolCalls, durationMs };
        // One clean for the whole turn, so an id has the same short name everywhere.
        return clean({ ...facts, requests: requests.slice(from), db });
      },
      close: user.logOut,
    };
  }

  const saveResults = (results: IntentResult[], finishedAt: string | null = null) =>
    save({ ...run, results, finishedAt }, secrets);

  console.log(`${chosen.length} intents with ${settings.model.id}.`);
  const usedBefore = countOf(run.results);
  try {
    const { results, stopped, error } = await runIntents({
      intents: chosen,
      previous: run.results,
      catalogue,
      maxRequests: options.maxRequests,
      openChat,
      wait: (ms) => sleep(ms, undefined, { signal: stop.signal }),
      now: Date.now,
      save: (saved) => saveResults(saved),
      log: (line) => console.log(line),
    });

    // The requests of a message that broke off are in no evidence. They were sent, so they count.
    const lost = structuredClone(requests.slice(countOf(results) - usedBefore));
    if (lost.length > 0) results.find(({ id }) => id === currentId)?.discarded.push({ requests: lost, violations: [] });

    const finished = results.every(({ status }) => status !== "not_run");
    await saveResults(results, finished ? new Date().toISOString() : null);

    const final = { ...run, results };
    console.log(`\n${resultTable(summarise(final, intentsOf(final)))}\n`);
    console.log(`Saved: ${fileOf(run.name, "json")} and ${fileOf(run.name, "md")}`);
    if (stopped !== null) {
      console.log(`The run stopped early: ${stop.signal.aborted ? "Ctrl+C" : stopped}. Go on with --name ${run.name} --resume.`);
      if (error !== null && !stop.signal.aborted) console.error(describe(error));
    }
    const passed = (id: number) => results.some((result) => result.id === id && result.status === "pass");
    process.exitCode = chosen.every(({ id }) => passed(id)) ? 0 : 1;
  } finally {
    console.log(`Gemini requests in this run: ${requests.length}`);
  }
}

const countOf = (results: IntentResult[]) => results.flatMap(requestsOf).length;

// ---------- Without Gemini ----------

async function judgeAgain(name: string): Promise<void> {
  const run = load(name);
  const results = run.results.map((result) => {
    const intent = INTENTS.find(({ id }) => id === result.id);
    if (!intent) throw new ScriptError(`There is no intent ${result.id} in data/intents.json`);
    return result.evidence ? { ...result, ...resultFrom(intent, result.evidence, catalogue) } : result;
  });
  const judged = { ...run, results };
  await save(judged, [process.env.GEMINI_API_KEY ?? "", process.env.DATABASE_URL ?? ""]);

  const moved = results.filter((result, index) => result.status !== run.results[index].status);
  console.log(resultTable(summarise(judged, intentsOf(judged))));
  console.log(`\nMoved: ${moved.map(({ id, status }) => `${id} is now ${status}`).join(", ") || "none"}`);
}

// ---------- Errors ----------

// Only our own errors are printed whole. Another one could hold a query with a user id, or the
// address of the database, so only its name, its code and where it happened are shown.
function describe(error: unknown): string {
  if (error instanceof AppError || error instanceof ScriptError) return error.message;
  if (!(error instanceof Error)) return "Unexpected problem";
  const { code } = (error.cause ?? error) as { code?: unknown };
  const places = (error.stack ?? "").split("\n").filter((line) => /^\s+at /.test(line)).slice(0, 5);
  return [`Unexpected problem: ${error.name}${typeof code === "string" ? ` ${code}` : ""}`, ...places].join("\n");
}

async function main(): Promise<void> {
  const options = parseOptions(process.argv.slice(2), INTENTS.map(({ id }) => id));
  if (options.kind === "compare") {
    console.log(compareRuns(load(options.before), load(options.after), INTENTS));
  } else if (options.kind === "judge") {
    await judgeAgain(options.name);
  } else {
    await runEval(options);
  }
}

main()
  .catch((error) => {
    console.error(describe(error));
    process.exitCode = 1;
  })
  .finally(closeDb);
