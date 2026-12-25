// FOR TESTS ONLY, never part of the app: the real app with a scripted model instead of Gemini.
//
//   browser -> http://localhost:3210 -> /api/chat: the real chat handlers with demo-model.ts
//                                    -> all other requests: a real Next server on a free port
//
// Accounts, /mcp, the database and every ordering rule are the real ones. It runs only on a
// database whose name ends in "_test", and it never gets a Gemini key.
//
//   node --import tsx tests/e2e/demo-server.ts          the built app (run npm run build first)
//   node --import tsx tests/e2e/demo-server.ts --dev    next dev, with hot reload
//
// Settings: TEST_DATABASE_URL, DEMO_PORT (3210), ORDER_STATUS_SPEEDUP (20: a 35-minute order takes
// about 105 seconds).
import { createServer, type IncomingMessage, request as httpRequest, type ServerResponse } from "node:http";
import { connect } from "node:net";
import type { Duplex } from "node:stream";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { NextRequest } from "next/server";
import { openMcp } from "@/server/genie/mcp";
import { createChatHandlers } from "@/server/http/chat";
import { SharedChatLimiter, SlidingWindowLimiter } from "@/server/lib/rate-limit";
import { createChatStore } from "@/server/services/chat";
import prepareDatabase from "../integration/global-setup";
import { assertTestDatabase, getTestDatabaseUrl } from "../integration/test-db";
import { freePort, type ServerHandle, startServer, stopServer } from "../mcp/server-process";
import { demoModel } from "./demo-model";

const PORT = Number(process.env.DEMO_PORT || 3210);
const NO_LIMIT = 1_000_000;

let next: ServerHandle | undefined;
let stopping = false;

async function main() {
  const databaseUrl = getTestDatabaseUrl();
  assertTestDatabase(databaseUrl); // first, so nothing connects to a wrong database
  process.env.DATABASE_URL = databaseUrl; // for the chat handlers in this process
  await prepareDatabase(); // migrates and seeds; users and orders stay

  next = await startServer({
    port: await freePort(),
    databaseUrl,
    command: process.argv.includes("--dev") ? "dev" : "start",
    env: { ORDER_STATUS_SPEEDUP: process.env.ORDER_STATUS_SPEEDUP || "20" },
  });
  const { child, port, baseUrl } = next;
  child.stdout?.pipe(process.stdout);
  child.stderr?.pipe(process.stderr);
  child.once("exit", () => void stop("The Next server has stopped.", 1));

  const chat = createDemoChat(`${baseUrl}/mcp`);
  const server = createServer((request, response) => {
    const isChat = request.url?.split("?")[0] === "/api/chat";
    const answer = isChat ? answerChat(chat, request, response) : forward(port, request, response);
    // A client that went away, or a Next server that is restarting.
    answer.catch(() => (response.headersSent ? response.destroy() : response.writeHead(502).end("The demo server got no answer")));
  });
  server.on("upgrade", (request, socket, head) => forwardUpgrade(port, request, socket, head));
  server.on("error", (error) => void stop(error.message, 1));
  server.listen(PORT, "localhost", () => {
    console.log(`Demo server with a scripted model: http://localhost:${PORT} (${new URL(databaseUrl).pathname.slice(1)})`);
  });
}

// ---------- The chat, with the scripted model ----------

type ChatHandlers = ReturnType<typeof createChatHandlers>;

function createDemoChat(mcpUrl: string): ChatHandlers {
  const shared = new SharedChatLimiter(NO_LIMIT, NO_LIMIT);
  return createChatHandlers({
    getModels: () => ({ model: demoModel, fallbackModel: null }),
    openMcp: (token) => openMcp({ url: mcpUrl, token }),
    store: createChatStore(),
    limiter: new SlidingWindowLimiter(NO_LIMIT, 60_000),
    getSharedLimiter: () => shared,
    now: () => new Date(),
    keepAlive: () => undefined, // this process stays alive anyway
  });
}

// Between Node's request and response, and the web ones that the handlers use.
async function answerChat(chat: ChatHandlers, request: IncomingMessage, response: ServerResponse): Promise<void> {
  const method = request.method as keyof ChatHandlers;
  if (!Object.hasOwn(chat, method)) return void response.writeHead(405).end();

  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) headers.set(name, String(value));
  const body = method === "POST" ? (Readable.toWeb(request) as ReadableStream) : undefined;
  const url = `http://${request.headers.host}${request.url}`;
  const answer = await chat[method](new NextRequest(url, { method, headers, body, duplex: "half" }));

  response.writeHead(answer.status, Object.fromEntries(answer.headers));
  if (!answer.body) return void response.end();
  // When the browser goes away this cancels the stream, as Next does. The turn itself goes on.
  await pipeline(Readable.fromWeb(answer.body as NodeReadableStream), response);
}

// ---------- Everything else goes to Next ----------

// The Host header stays as it is, so Next sees the address that the browser uses.
function forward(port: number, request: IncomingMessage, response: ServerResponse): Promise<void> {
  return new Promise((resolve, reject) => {
    const { method, url, headers } = request;
    const target = { host: "127.0.0.1", port, method, path: url, headers: { ...headers, connection: "close" }, agent: false };
    const forwarded = httpRequest(target, (answer) => {
      response.writeHead(answer.statusCode!, answer.headers);
      pipeline(answer, response).then(resolve, reject);
    });
    forwarded.on("error", reject);
    response.on("close", () => forwarded.destroy());
    request.pipe(forwarded);
  });
}

// The websocket of next dev (hot reload): sends the same request, then joins both sockets.
function forwardUpgrade(port: number, request: IncomingMessage, browser: Duplex, head: Buffer): void {
  const server = connect(port, "127.0.0.1", () => {
    const lines = [`${request.method} ${request.url} HTTP/1.1`];
    for (let i = 0; i < request.rawHeaders.length; i += 2) lines.push(`${request.rawHeaders[i]}: ${request.rawHeaders[i + 1]}`);
    server.write(`${lines.join("\r\n")}\r\n\r\n`);
    server.write(head);
    browser.pipe(server).pipe(browser);
  });
  server.on("error", () => browser.destroy());
  server.on("close", () => browser.destroy());
  browser.on("error", () => server.destroy());
  browser.on("close", () => server.destroy());
}

// ---------- Stopping ----------

// When this process is killed and none of this runs, the guard in server-process.ts ends Next.
async function stop(reason: string, exitCode: number): Promise<void> {
  if (stopping) return;
  stopping = true;
  console.log(reason);
  if (next) await stopServer(next);
  process.exit(exitCode);
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"] as const) {
  process.on(signal, () => void stop("Stopping the demo server.", 0));
}

main().catch((error: unknown) => stop(error instanceof Error ? error.message : String(error), 1));
