import { NextResponse, type NextRequest } from "next/server";
import { clearAuthCookie, getRequestToken } from "@/server/http/auth";
import { handleRoute } from "@/server/http/route";
import { logOut } from "@/server/services/auth";

// Deletes the token on the server, then clears the cookie. Always 204, even without a token.
export async function POST(request: NextRequest) {
  return handleRoute(async () => {
    const token = getRequestToken(request);
    if (token) await logOut(token);
    const response = new NextResponse(null, { status: 204 });
    clearAuthCookie(response);
    return response;
  });
}
