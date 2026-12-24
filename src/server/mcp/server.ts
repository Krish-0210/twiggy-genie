// Builds one MCP server for one request and one user. The endpoint makes a new one for every
// HTTP request, so nothing is shared between requests or users.
import { McpServer } from "@modelcontextprotocol/server";
import type { User } from "@/server/db/schema";
import { SERVER_INSTRUCTIONS } from "@/server/mcp/descriptions";
import { registerTwiggyTools } from "@/server/mcp/tools";

export function createTwiggyMcpServer(user: User): McpServer {
  const server = new McpServer({ name: "twiggy", version: "1.0.0" }, { instructions: SERVER_INSTRUCTIONS });
  registerTwiggyTools(server, user);
  return server;
}
