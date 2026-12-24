// The Twiggy MCP tools. Each tool is a thin wrapper: parse the arguments, call one service,
// pick the output fields. No business rule lives here.
import type { McpServer } from "@modelcontextprotocol/server";
import type { User } from "@/server/db/schema";

// Tasks 28 and 29 add the 8 tools here. Every tool closes over `user`, which always comes from
// the bearer token, never from a tool argument.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function registerTwiggyTools(server: McpServer, user: User): void {}
