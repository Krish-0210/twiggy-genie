// Builds one MCP server for one request and one user. The endpoint makes a new one for every
// HTTP request, so nothing is shared between requests or users.
import { McpServer } from "@modelcontextprotocol/server";
import type { User } from "@/server/db/schema";
import { SERVER_INSTRUCTIONS } from "@/server/mcp/descriptions";
import { formatSdkInputErrors } from "@/server/mcp/results";
import { registerTwiggyTools } from "@/server/mcp/tools";

export function createTwiggyMcpServer(user: User): McpServer {
  const server = new McpServer({ name: "twiggy", version: "1.0.0" }, { instructions: SERVER_INSTRUCTIONS });
  registerTwiggyTools(server, user);

  // Arguments that fail a tool's input schema are refused by the SDK before our handler runs,
  // with its own one-line text. This middleware (the SDK's request middleware hook, `use`,
  // marked experimental in 2.6.0) wraps the SDK's tools/call handler without replacing it, and
  // rewrites only that text into the three-line tool error format, so the code, message and
  // next step are in the text like every other refusal. The tests pin this behaviour.
  // Removing this line falls back to the SDK's own one-line text (see ARCHITECTURE trade-offs).
  server.server.use("tools/call", formatSdkInputErrors);
  return server;
}
