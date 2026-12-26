// The /mcp endpoint: Origin check, bearer auth, rate limit, then the SDK's stateless handler.
// The SDK handler does no auth, Origin or Host checks of its own, so they run here first.
// No Next.js imports: it takes a Web Request and returns a Web Response.
import {
  createMcpHandler,
  originValidationResponse,
  type AuthInfo,
  type McpHttpHandler,
} from "@modelcontextprotocol/server";
import type { User } from "@/server/db/schema";
import { getEnv } from "@/server/env";
import { parseBearerHeader } from "@/server/lib/bearer";
import { MCP_MAX_REQUESTS_PER_MINUTE, mcpLimiter } from "@/server/lib/rate-limit";
import { createTwiggyMcpServer } from "@/server/mcp/server";
import { getUserByToken } from "@/server/services/auth";

const MISSING_TOKEN_MESSAGE =
  "Missing bearer token. Send Authorization: Bearer <token>. Get a test token with POST /api/eval/token.";
const INVALID_TOKEN_MESSAGE =
  "Invalid or expired token. Get a new token with POST /api/eval/token or by logging in.";

export async function handleMcpHttpRequest(request: Request): Promise<Response> {
  // 1. Origin. The spec requires 403 for an Origin header that is present and not allowed.
  //    Clients that send no Origin header (most MCP clients) connect normally. The list comes
  //    from MCP_ALLOWED_ORIGIN_HOSTNAMES, so the live domain needs no code change.
  let allowedHostnames: string[];
  try {
    allowedHostnames = getEnv().MCP_ALLOWED_ORIGIN_HOSTNAMES;
  } catch (error) {
    // A bad env value: the error message names the variable, so log it and answer 500.
    console.error(error);
    return internalErrorResponse();
  }
  const rejected = originValidationResponse(request, allowedHostnames);
  if (rejected) return rejected;

  // 2. Bearer token, from the Authorization header only. The twiggy_token cookie is never
  //    read here, so a web page cannot use a browser session against /mcp.
  let token: string | null;
  try {
    token = parseBearerHeader(request.headers.get("authorization"));
  } catch {
    return unauthorizedResponse("invalid_token");
  }
  if (token === null) return unauthorizedResponse("missing");

  // 3. User. Unknown, expired and logged-out tokens all give null. Never log the token or
  //    the headers.
  let user: User | null;
  try {
    user = await getUserByToken(token);
  } catch (error) {
    console.error(error);
    return internalErrorResponse();
  }
  if (!user) return unauthorizedResponse("invalid_token");

  // 4. Rate limit, per user, so all tokens of one user share it. It comes after the checks
  //    above, so a refused Origin or token is never counted.
  const retryAfterSeconds = mcpLimiter.hit(user.id);
  if (retryAfterSeconds > 0) return rateLimitedResponse(retryAfterSeconds);

  // 5. MCP. The user travels to the per-request server factory inside authInfo, so every
  //    tool acts for the token's user and no tool has a user argument.
  const authInfo: AuthInfo = { token, clientId: user.id, scopes: [], extra: { user } };
  return getMcpHandler().fetch(request, { authInfo });
}

function jsonRpcErrorResponse(status: number, code: number, message: string, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify({ jsonrpc: "2.0", error: { code, message } }), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

// 401 with a WWW-Authenticate challenge. Twiggy uses its own opaque tokens, not OAuth, so there
// is no resource_metadata parameter.
function unauthorizedResponse(kind: "missing" | "invalid_token"): Response {
  const challenge = kind === "missing" ? 'Bearer realm="twiggy"' : 'Bearer realm="twiggy", error="invalid_token"';
  const message = kind === "missing" ? MISSING_TOKEN_MESSAGE : INVALID_TOKEN_MESSAGE;
  return jsonRpcErrorResponse(401, -32001, message, { "WWW-Authenticate": challenge });
}

function rateLimitedResponse(retryAfterSeconds: number): Response {
  const message = `Too many requests: at most ${MCP_MAX_REQUESTS_PER_MINUTE} a minute per user. Try again in ${retryAfterSeconds} seconds.`;
  return jsonRpcErrorResponse(429, -32005, message, { "Retry-After": String(retryAfterSeconds) });
}

function internalErrorResponse(): Response {
  return jsonRpcErrorResponse(500, -32603, "Internal error");
}

// Only step 3 sets authInfo, and it always puts the user in extra.
function userFromAuthInfo(authInfo: AuthInfo | undefined): User {
  const user = authInfo?.extra?.user;
  if (!user) throw new Error("The MCP request has no authenticated user");
  return user as User;
}

// Created once per process. The factory runs once per HTTP request, so there are no sessions
// and nothing to lose on a restart. 2025-era clients (initialize) are served the same way,
// statelessly, and GET and DELETE get 405 because there are no streams or sessions.
let handler: McpHttpHandler | undefined;

function getMcpHandler(): McpHttpHandler {
  handler ??= createMcpHandler((ctx) => createTwiggyMcpServer(userFromAuthInfo(ctx.authInfo)), {
    responseMode: "json",
    legacy: "stateless",
    onerror: (error) => console.error(error),
  });
  return handler;
}
