// Starts and stops a real Next server as a child process: next start for the MCP tests, which
// talk to the running /mcp endpoint over real HTTP, and next start or next dev for the demo server.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";

export type ServerHandle = {
  child: ChildProcess;
  port: number;
  baseUrl: string;
  // The last lines the server printed, shown when it fails to start.
  output: string[];
  guard: ChildProcess;
};

export type ServerOptions = {
  port: number;
  databaseUrl: string;
  command?: "start" | "dev";
  // Extra variables. The database and the blank Gemini values cannot be changed with this.
  env?: Record<string, string>;
};

const MAX_OUTPUT_LINES = 200;
const START_TIMEOUT_MS = 60_000;
const STOP_TIMEOUT_MS = 10_000;

// Asks the operating system for a free port: listen on port 0, read it, close again.
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      if (address === null || typeof address === "string") {
        probe.close();
        reject(new Error("Could not read the free port"));
        return;
      }
      probe.close(() => resolve(address.port));
    });
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function isHealthy(baseUrl: string): Promise<boolean> {
  try {
    const response = await fetch(`${baseUrl}/api/health`);
    if (response.status !== 200) return false;
    const body = (await response.json()) as { db?: string };
    return body.db === "ok";
  } catch {
    return false;
  }
}

// A small second process that ends the server when this process is gone. It notices that by its
// closed input, so it also works when this process was killed and could not clean up itself.
function startGuard(serverPid: number): ChildProcess {
  const script = `
    const { spawnSync } = require("node:child_process");
    process.stdin.resume().on("close", () => {
      if (process.platform === "win32") spawnSync("taskkill", ["/pid", "${serverPid}", "/T", "/F"], { windowsHide: true });
      else try { process.kill(${serverPid}); } catch {}
    });`;
  return spawn(process.execPath, ["-e", script], { stdio: ["pipe", "ignore", "ignore"], windowsHide: true });
}

export async function startServer(options: ServerOptions): Promise<ServerHandle> {
  const { command = "start" } = options;
  const root = process.cwd();
  if (command === "start" && !existsSync(path.join(root, ".next", "BUILD_ID"))) {
    throw new Error("Run npm run build first (npm run test:mcp does this).");
  }

  const nextBin = path.join(root, "node_modules", "next", "dist", "bin", "next");
  // Explicit env vars win over the .env file that Next loads, so the server uses the test
  // database. globalSetup proves this before any test runs. The extra allowed.example host lets
  // a test prove that the running server reads its Origin allowlist from env.
  const child = spawn(process.execPath, [nextBin, command, "-p", String(options.port), "-H", "127.0.0.1"], {
    cwd: root,
    env: {
      ...process.env,
      ORDER_STATUS_SPEEDUP: "1",
      MCP_ALLOWED_ORIGIN_HOSTNAMES: "localhost,127.0.0.1,allowed.example",
      NODE_ENV: command === "dev" ? "development" : "production",
      ...options.env,
      DATABASE_URL: options.databaseUrl,
      // Blank, so the server under test never gets the real key from .env.
      GEMINI_API_KEY: "",
      GEMINI_MODEL: "",
      GEMINI_FALLBACK_MODEL: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });

  const output: string[] = [];
  const keep = (chunk: Buffer) => {
    for (const line of chunk.toString().split(/\r?\n/)) {
      if (line.trim() === "") continue;
      output.push(line);
      if (output.length > MAX_OUTPUT_LINES) output.shift();
    }
  };
  child.stdout?.on("data", keep);
  child.stderr?.on("data", keep);

  let exited = false;
  child.once("exit", () => {
    exited = true;
  });

  const handle: ServerHandle = {
    child,
    port: options.port,
    baseUrl: `http://127.0.0.1:${options.port}`,
    output,
    guard: startGuard(child.pid!),
  };

  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (exited) break;
    if (await isHealthy(handle.baseUrl)) return handle;
    await sleep(250);
  }

  await stopServer(handle);
  throw new Error(`The test server did not become healthy. Last output:\n${output.join("\n")}`);
}

export async function stopServer(handle: ServerHandle): Promise<void> {
  const { child, guard } = handle;
  guard.kill(); // no longer needed
  if (child.exitCode !== null || child.signalCode !== null || child.pid === undefined) return;

  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  if (process.platform === "win32") {
    // /T also ends the child processes of the server, /F forces it.
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
  } else {
    child.kill("SIGTERM");
  }
  // The timer is cleared, so a finished stop leaves nothing that keeps the process alive.
  let timer: NodeJS.Timeout | undefined;
  const timedOut = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, STOP_TIMEOUT_MS);
  });
  await Promise.race([exited, timedOut]);
  clearTimeout(timer);
  // Release the pipes, so nothing keeps the test process alive.
  child.stdout?.destroy();
  child.stderr?.destroy();
}
