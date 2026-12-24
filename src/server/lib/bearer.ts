// One rule for reading "Authorization: Bearer <token>", shared by the REST routes and /mcp.
// No Next.js imports, so the MCP endpoint can use it too.
import { unauthorized } from "@/server/errors";

// Returns null when there is no Authorization header. A header that is present but not
// "Bearer <token>" (a blank token, extra words, or another scheme such as Basic) throws a 401,
// so a client with a broken header is never silently treated as anonymous.
export function parseBearerHeader(header: string | null): string | null {
  if (header === null) return null;
  const match = header.match(/^Bearer\s+(\S+)\s*$/i);
  if (!match) throw unauthorized("Authorization header must be: Bearer <token>");
  return match[1];
}
