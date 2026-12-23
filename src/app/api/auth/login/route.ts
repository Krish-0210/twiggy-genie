import { NextResponse, type NextRequest } from "next/server";
import { getClientIp, setAuthCookie } from "@/server/http/auth";
import { handleRoute, readJsonBody } from "@/server/http/route";
import { logInSchema } from "@/server/schemas/auth";
import { logIn } from "@/server/services/auth";
import { toProfileJson } from "@/server/services/profile";

// Too many failures give 429 with a Retry-After header (set by handleRoute).
export async function POST(request: NextRequest) {
  return handleRoute(async () => {
    const input = logInSchema.parse(await readJsonBody(request));
    const { token, user } = await logIn(input, { clientIp: getClientIp(request) });
    const response = NextResponse.json({ token, user: toProfileJson(user) }, { status: 200 });
    setAuthCookie(response, token);
    return response;
  });
}
