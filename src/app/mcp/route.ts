import { handleMcpHttpRequest } from "@/server/mcp/endpoint";

export const dynamic = "force-dynamic";

// The MCP endpoint at exactly /mcp. POST does the MCP work. GET and DELETE pass the same Origin
// and auth checks, then the SDK answers 405, because there are no streams or sessions.
export async function POST(request: Request) {
  return handleMcpHttpRequest(request);
}

export async function GET(request: Request) {
  return handleMcpHttpRequest(request);
}

export async function DELETE(request: Request) {
  return handleMcpHttpRequest(request);
}
