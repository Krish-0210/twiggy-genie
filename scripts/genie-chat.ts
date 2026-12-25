// Talk to Genie in the terminal and see its tool calls. The app must be running (npm start).
// Run with: npm run genie:chat veg "peanut" Bengaluru 500
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { AppError } from "@/server/errors";
import { sendMessage } from "@/server/genie/conversation";
import { createMemoryStore } from "@/server/genie/memory-store";
import { evalTokenSchema, type EvalTokenInput } from "@/server/schemas/eval";
import { createPrinter, createTestUser, genieDeps, loadSettings, ScriptError } from "./genie-shared";

const USAGE =
  'Usage: npm run genie:chat <diet> <allergens> <city> <budget>, for example: npm run genie:chat veg "peanut, dairy" Bengaluru 500 (write "none" for no allergens)';

// The test user's diet, allergens, city and budget, from the command line.
function readArguments(args: string[]): EvalTokenInput {
  const [diet, allergens = "", city, budget] = args;
  const input = evalTokenSchema.safeParse({
    diet,
    allergens: allergens.toLowerCase() === "none" ? [] : allergens.split(",").map((part) => part.trim()),
    city,
    budget: Number(budget),
  });
  if (args.length !== 4 || !input.success) throw new ScriptError(USAGE);
  return input.data;
}

async function main() {
  const input = readArguments(process.argv.slice(2));
  const settings = loadSettings();
  const user = await createTestUser(settings.appUrl, input);

  const store = createMemoryStore();
  const { printEvent, printModelCall } = createPrinter(settings.model.id);
  const deps = { ...genieDeps(settings, user, store, printModelCall), emit: printEvent };

  const lines = createInterface({ input: process.stdin, output: process.stdout, prompt: "You: " });
  let closed = false;
  lines.on("close", () => (closed = true));
  const prompt = () => {
    if (!closed) lines.prompt();
  };

  // Ctrl+C: log out first, also in the middle of a reply.
  const quit = () => void user.logOut().then(() => process.exit(130));
  lines.on("SIGINT", quit);
  process.on("SIGINT", quit);

  try {
    const { diet, allergens, city, default_budget } = user.profile;
    console.log(
      `New test user: ${diet}, allergens: ${allergens.join(", ") || "none"}, ${city}, budget Rs ${default_budget}.`,
    );
    console.log("Type a message. /clear starts the chat again, /exit ends it.");
    prompt();

    // Ends on /exit, or when the input is closed.
    for await (const line of lines) {
      const text = line.trim();
      if (text === "/exit") break;
      if (text === "/clear") {
        await store.clear(user.profile.id);
        console.log("Chat cleared. The cart stays as it is.");
      } else if (text !== "") {
        await sendMessage(deps, { userId: user.profile.id, profile: user.profile, messageId: randomUUID(), text });
      }
      prompt();
    }
  } finally {
    lines.close();
    await user.logOut();
  }
}

main().catch((error) => {
  // AppError is Genie's own friendly error, for example a missing key. Its message names the
  // variable, never a value.
  if (error instanceof AppError) console.error(`${error.message} Add it to the .env file, then run this again.`);
  else if (error instanceof ScriptError) console.error(error.message);
  else console.error(error);
  process.exitCode = 1;
});
