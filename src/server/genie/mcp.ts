// Genie's connection to our own /mcp endpoint, over HTTP and with the logged-in user's token.
// It knows nothing about the confirmation rules: those are in gate.ts, applied by tools.ts.
//
// One call here is at most one tools/call request. The client library can resend a call in two
// cases, and both are turned off: after a header mismatch (by passing toolDefinition) and when a
// server asks for more input (autoFulfill: false).
import {
  Client,
  SdkHttpError,
  StreamableHTTPClientTransport,
  type Tool,
  UnauthorizedError,
} from "@modelcontextprotocol/client";
import type { ToolName } from "@/server/mcp/descriptions";
import { formatToolErrorText } from "@/server/mcp/results";
import { GENIE_ERROR_INFO, genieError } from "./errors";
import { TOOL_LABELS } from "./events";
import { type CallResult, errorCodeOf } from "./gate";
import { MCP_CALL_TIMEOUT_MS } from "./limits";

export type McpToolInfo = { name: ToolName; description: string; inputSchema: Tool["inputSchema"] };

export type McpConnection = {
  tools: McpToolInfo[];
  // Never throws: every failure is a "refused" or "unknown" result.
  call(tool: ToolName, args: Record<string, unknown>): Promise<CallResult>;
  close(): Promise<void>;
};

export type McpOptions = {
  url: string;
  token: string; // the user's token, sent only in the Authorization header
  fetch?: typeof fetch;
};

// Throws a friendly error when /mcp cannot be reached or refuses the token. Raw errors are
// dropped here, because they could contain the address or the token.
export async function openMcp({ url, token, fetch }: McpOptions): Promise<McpConnection> {
  const client = new Client(
    { name: "genie", version: "1.0.0" },
    { versionNegotiation: { mode: { pin: "2026-07-28" } }, inputRequired: { autoFulfill: false } },
  );

  let definitions: Map<ToolName, Tool>;
  try {
    const transport = new StreamableHTTPClientTransport(new URL(url), {
      authProvider: { token: async () => token },
      requestInit: { redirect: "error" }, // the token must never follow a redirect
      fetch,
    });
    await client.connect(transport, { timeout: MCP_CALL_TIMEOUT_MS });
    const { tools } = await client.listTools(undefined, { timeout: MCP_CALL_TIMEOUT_MS });
    definitions = knownTools(tools);
  } catch (error) {
    await closeQuietly(client);
    throw genieError(isUnauthorized(error) ? "UNAUTHORIZED" : "TOOLS_UNAVAILABLE");
  }

  return {
    tools: [...definitions].map(([name, tool]) => ({
      name,
      description: tool.description ?? "",
      inputSchema: tool.inputSchema,
    })),

    async call(tool, args) {
      try {
        const result = await client.callTool(
          { name: tool, arguments: args },
          { timeout: MCP_CALL_TIMEOUT_MS, toolDefinition: definitions.get(tool) },
        );
        if (result.isError) {
          const text = textOf(result.content);
          return errorCodeOf(text) === null ? { kind: "unknown" } : { kind: "refused", text };
        }
        if (result.structuredContent === undefined) return { kind: "unknown" };
        return { kind: "ok", data: result.structuredContent };
      } catch (error) {
        // A 401 comes before any tool runs, so we know that nothing happened.
        if (isUnauthorized(error)) return { kind: "refused", text: UNAUTHORIZED_TEXT };
        // A timeout, a broken connection or a result that does not match the output schema:
        // the call may have worked on the server.
        return { kind: "unknown" };
      }
    },

    close: () => closeQuietly(client),
  };
}

const UNAUTHORIZED_TEXT = formatToolErrorText(
  "UNAUTHORIZED",
  GENIE_ERROR_INFO.UNAUTHORIZED.message,
  GENIE_ERROR_INFO.UNAUTHORIZED.nextStep,
);

// Keeps only the 8 tools Genie knows, and needs all of them.
function knownTools(tools: Tool[]): Map<ToolName, Tool> {
  const known = new Map<ToolName, Tool>();
  for (const name of Object.keys(TOOL_LABELS) as ToolName[]) {
    const tool = tools.find((candidate) => candidate.name === name);
    if (!tool) throw new Error(`/mcp has no tool ${name}`);
    known.set(name, tool);
  }
  return known;
}

function isUnauthorized(error: unknown): boolean {
  return error instanceof UnauthorizedError || (error instanceof SdkHttpError && error.status === 401);
}

function textOf(content: { type: string; text?: unknown }[]): string {
  return content.map((block) => (block.type === "text" ? String(block.text) : "")).join("\n");
}

async function closeQuietly(client: Client): Promise<void> {
  try {
    await client.close();
  } catch {
    // Nothing more to do: the connection is not used again.
  }
}
