// What really goes to Gemini: the real provider with a stubbed fetch, so nothing leaves this
// computer. Gemini signs its function calls, and the signatures must come back unchanged in
// later turns, after the messages were saved as JSON.
import { createMcpHandler } from "@modelcontextprotocol/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { User } from "@/server/db/schema";
import { type GenieDeps, sendMessage } from "@/server/genie/conversation";
import { openMcp } from "@/server/genie/mcp";
import { createMemoryStore } from "@/server/genie/memory-store";
import { createGeminiModel } from "@/server/genie/model";
import { createTwiggyMcpServer } from "@/server/mcp/server";
import { fakeMcp } from "../genie/fake-mcp";

const KEY = "not-a-real-key";
const CALL_SIGNATURE = "c2lnbmF0dXJlLW9mLXRoZS1jYWxs+/==";
const TEXT_SIGNATURE = "c2lnbmF0dXJlLW9mLXRoZS10ZXh0";
const PROFILE = {
  diet: "veg" as const,
  allergens: [],
  city: "Pune" as const,
  address: { line: "1 Test Road" },
  default_budget: 500,
};

type Part = Record<string, unknown>;
type Body = {
  contents: { role: string; parts: Part[] }[];
  systemInstruction: { parts: { text: string }[] };
  tools: { functionDeclarations: { name: string; description: string; parametersJsonSchema: unknown }[] }[];
  generationConfig: Record<string, unknown>;
};

const requests: { url: string; headers: Headers; body: Body }[] = [];
const answers: (() => Response)[] = [];

beforeEach(() => {
  requests.length = 0;
  answers.length = 0;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    requests.push({ url, headers: new Headers(init.headers), body: JSON.parse(String(init.body)) as Body });
    const answer = answers.shift();
    if (!answer) throw new Error("No answer left");
    return answer();
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// One streamed answer of generateContent.
function gemini(...parts: Part[]): () => Response {
  const chunks = parts.map((part, index) => ({
    candidates: [
      { content: { role: "model", parts: [part] }, ...(index === parts.length - 1 ? { finishReason: "STOP" } : {}) },
    ],
    usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 5, totalTokenCount: 55 },
  }));
  const text = chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("");
  return () => new Response(text, { headers: { "Content-Type": "text/event-stream" } });
}

// The real tool list of our server. Reading it needs no database.
async function realTools() {
  const handler = createMcpHandler(() => createTwiggyMcpServer({} as User), { responseMode: "json" });
  const connection = await openMcp({
    url: "http://127.0.0.1/mcp",
    token: "t",
    fetch: (url, init) => handler.fetch(new Request(url, init)),
  });
  await connection.close();
  return connection.tools;
}

let store = createMemoryStore();

function depsWith(model: string): GenieDeps {
  return {
    model: createGeminiModel({ apiKey: KEY, model }),
    fallbackModel: null,
    openMcp: async () => fakeMcp(),
    store,
    now: () => new Date(),
  };
}

const emit = () => undefined;

test.each([
  ["gemini-helium", "gemini-helium"],
  ["gemini-helium", "gemini-3.5-flash-lite"],
  ["gemini-3.5-flash-lite", "gemini-helium"],
])("signatures from %s go back unchanged to %s in the next turn", async (first, second) => {
  store = createMemoryStore();
  answers.push(
    gemini(
      { text: "The user wants dal.", thought: true },
      { functionCall: { name: "search_restaurants", args: { q: "dal" } }, thoughtSignature: CALL_SIGNATURE },
    ),
    gemini({ text: "I found " }, { text: "one dal." }, { text: "", thoughtSignature: TEXT_SIGNATURE }),
    gemini({ text: "You are welcome." }),
  );

  const user = { userId: "u", profile: PROFILE };
  const one = await sendMessage({ ...depsWith(first), emit }, { ...user, messageId: "1", text: "dal please" });
  expect(one).toMatchObject({ status: "done", reply: "I found one dal.", model: first, inputTokens: 100 });
  const two = await sendMessage({ ...depsWith(second), emit }, { ...user, messageId: "2", text: "thanks" });
  expect(two).toMatchObject({ status: "done", reply: "You are welcome.", model: second });

  // Inside the first turn, and in the next turn after JSON.
  expect(callPart(requests[1].body)).toMatchObject({ thoughtSignature: CALL_SIGNATURE });
  const last = requests[2];
  expect(last.url).toContain(`/models/${second}:streamGenerateContent`);
  expect(callPart(last.body)).toMatchObject({
    functionCall: { name: "search_restaurants", args: { q: "dal" } },
    thoughtSignature: CALL_SIGNATURE,
  });
  const parts = last.body.contents.flatMap((content) => content.parts);
  expect(parts.find((part) => part.text === "I found one dal.")).toMatchObject({ thoughtSignature: TEXT_SIGNATURE });
  expect(parts.some((part) => "functionResponse" in part)).toBe(true);
  expect(last.body.contents.map((content) => content.role)).toEqual(["user", "model", "user", "model", "user"]);
  // The whole old turn is the same as in the request inside that turn.
  expect(last.body.contents.slice(0, 3)).toEqual(requests[1].body.contents);
});

function callPart(body: Body): Part | undefined {
  return body.contents.flatMap((content) => content.parts).find((part) => "functionCall" in part);
}

test("the instructions, the thinking level and the key are where they belong", async () => {
  store = createMemoryStore();
  answers.push(gemini({ text: "Hello!" }));
  await sendMessage(
    { ...depsWith("gemini-helium"), emit },
    { userId: "u", profile: PROFILE, messageId: "1", text: "hi" },
  );
  const [{ url, headers, body }] = requests;
  expect(body.systemInstruction.parts[0].text).toContain("<current_state>");
  expect(body.generationConfig).toMatchObject({ thinkingConfig: { thinkingLevel: "low" } });
  expect(headers.get("x-goog-api-key")).toBe(KEY);
  expect(url + JSON.stringify(body)).not.toContain(KEY);
});

test("the SDK sends our real tool schemas without dropping anything", async () => {
  store = createMemoryStore();
  answers.push(gemini({ text: "Hello!" }));
  const tools = await realTools();
  const deps = { ...depsWith("gemini-helium"), openMcp: async () => ({ ...fakeMcp(), tools }), emit };
  await sendMessage(deps, { userId: "u", profile: PROFILE, messageId: "1", text: "hi" });

  const sent = requests[0].body.tools[0].functionDeclarations;
  expect(sent).toHaveLength(8);
  expect(sent.map((tool) => ({ name: tool.name, description: tool.description, inputSchema: tool.parametersJsonSchema })))
    .toEqual(tools);
});
